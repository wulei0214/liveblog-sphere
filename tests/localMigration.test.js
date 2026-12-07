import test from 'node:test';
import assert from 'node:assert/strict';

import { buildExportDocument, serializeExport, defaultExportFilename } from '../src/lib/localExport.js';
import { previewImport, applyImport, restoreFromBackup } from '../src/lib/localImport.js';

/**
 * MIG-01 / MIG-02 导出导入测试
 * 验收边界：不清空/覆盖原始数据；幂等导入；冲突报告；失败可重试；保留原始副本。
 */

const createMemoryStorage = (initial = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    get length() {
      return values.size;
    },
    key: (index) => Array.from(values.keys())[index] ?? null,
    _map: values,
  };
};

const NOW = new Date('2026-12-07T08:00:00.000Z');

/* ---------------- MIG-01 导出 ---------------- */

test('导出：包含全部非空表与 lb2:* 动态键，空表跳过', () => {
  const storage = createMemoryStorage({
    users: JSON.stringify([{ id: 'u1' }]),
    posts: JSON.stringify([{ id: 'p1', status: 'published' }]),
    'lb2:posts': JSON.stringify([{ id: 'p2' }]),
    'lb2:memberships': JSON.stringify([{ id: 'm1', userId: 'u1' }]),
    categories: null,
  });
  const doc = buildExportDocument(storage, NOW);
  assert.equal(doc.format, 'mig.v1');
  assert.equal(doc.exportedAt, '2026-12-07T08:00:00.000Z');
  assert.deepEqual(Object.keys(doc.tables).sort(), ['lb2:memberships', 'lb2:posts', 'posts', 'users']);
  // 原始数据未动
  assert.equal(storage.getItem('users'), JSON.stringify([{ id: 'u1' }]));
});

test('导出：损坏表原样标记 _malformed，不静默丢弃', () => {
  const storage = createMemoryStorage({ posts: '{not-json' });
  const doc = buildExportDocument(storage, NOW);
  assert.deepEqual(doc.tables.posts, { _malformed: true });
});

test('导出：serializeExport 输出可解析 JSON；默认文件名带日期', () => {
  const doc = buildExportDocument(createMemoryStorage(), NOW);
  const parsed = JSON.parse(serializeExport(doc));
  assert.equal(parsed.format, 'mig.v1');
  assert.equal(defaultExportFilename(NOW), 'liveblog-export-2026-12-07.json');
});

/* ---------------- MIG-02 预览 ---------------- */

const makeDoc = (tables) => ({ format: 'mig.v1', exportedAt: NOW.toISOString(), tables });

test('预览：拒绝错误格式与缺 tables', () => {
  const storage = createMemoryStorage();
  assert.equal(previewImport(null, storage).canApply, false);
  assert.match(previewImport(null, storage).reason, /不是有效的 JSON/);
  assert.match(previewImport({ format: 'mig.v9', tables: {} }, storage).reason, /不支持的导出格式/);
  assert.match(previewImport({ format: 'mig.v1' }, storage).reason, /缺少 tables/);
});

test('预览：区分新增/冲突/缺 id/损坏表；损坏表阻止导入', () => {
  const storage = createMemoryStorage({
    users: JSON.stringify([{ id: 'u1', username: '已有用户' }]),
  });
  const doc = makeDoc({
    users: [{ id: 'u1', username: '已有用户' }, { id: 'u2', username: '新用户' }],
    posts: [{ id: 'p1', title: '新文章' }, { title: '无 id' }],
    tags: { _malformed: true },
  });
  const report = previewImport(doc, storage);
  assert.equal(report.tables.users.adds, 1);
  assert.equal(report.tables.users.conflicts, 1);
  assert.equal(report.tables.posts.adds, 1);
  assert.equal(report.tables.posts.errors.length, 1);
  assert.equal(report.tables.tags.kind, 'malformed');
  assert.equal(report.canApply, false);
  assert.match(report.reason, /损坏表/);
  // 预览只读：存储未变
  assert.equal(storage.getItem('users'), JSON.stringify([{ id: 'u1', username: '已有用户' }]));
});

test('预览：全部冲突时 canApply=false 且理由明确', () => {
  const storage = createMemoryStorage({ users: JSON.stringify([{ id: 'u1' }]) });
  const report = previewImport(makeDoc({ users: [{ id: 'u1' }] }), storage);
  assert.equal(report.canApply, false);
  assert.match(report.reason, /没有可新增/);
});

test('预览：posts 里 scheduled 记录进 scheduledToDraft 清单', () => {
  const storage = createMemoryStorage();
  const doc = makeDoc({ posts: [{ id: 'p1', title: '定时文章', status: 'scheduled', scheduledAt: '2026-07-01T00:00:00.000Z' }] });
  const report = previewImport(doc, storage);
  assert.deepEqual(report.scheduledToDraft, [{ id: 'p1', title: '定时文章', scheduledAt: '2026-07-01T00:00:00.000Z' }]);
});

/* ---------------- MIG-02 应用 ---------------- */

test('应用：只写新增，冲突跳过；写前备份且不覆盖已有备份', () => {
  const storage = createMemoryStorage({ users: JSON.stringify([{ id: 'u1' }]) });
  const backup = createMemoryStorage();
  backup.setItem('mig:backup:users', '{"旧备份":true}');

  const doc = makeDoc({ users: [{ id: 'u1' }, { id: 'u2', username: '新' }] });
  const result = applyImport(doc, { storage, backupStorage: backup });

  assert.equal(result.applied, true);
  assert.equal(result.tables.users.written, 1);
  assert.equal(result.tables.users.skipped, 1);
  // 既有备份未被覆盖
  assert.equal(backup.getItem('mig:backup:users'), '{"旧备份":true}');
  // 写入后数据 = 原有 + 新增
  assert.deepEqual(JSON.parse(storage.getItem('users')), [{ id: 'u1' }, { id: 'u2', username: '新' }]);
});

test('应用幂等：同一文档重复导入第二次全跳过、内容不变', () => {
  const storage = createMemoryStorage();
  const doc = makeDoc({ users: [{ id: 'u1' }, { id: 'u2' }] });

  const first = applyImport(doc, { storage });
  assert.equal(first.tables.users.written, 2);
  const afterFirst = storage.getItem('users');

  const second = applyImport(doc, { storage });
  assert.equal(second.tables.users.written, 0);
  assert.equal(second.tables.users.skipped, 2);
  assert.equal(second.applied, false);
  assert.equal(storage.getItem('users'), afterFirst);
});

test('应用：scheduled 文章按 draft 写入，不自动变 published', () => {
  const storage = createMemoryStorage();
  const doc = makeDoc({ posts: [{ id: 'p1', title: '定时', status: 'scheduled', scheduledAt: '2026-07-01T00:00:00.000Z' }] });
  applyImport(doc, { storage });
  const written = JSON.parse(storage.getItem('posts'))[0];
  assert.equal(written.status, 'draft');
  assert.equal(written.scheduledAt, '2026-07-01T00:00:00.000Z');
});

test('应用：本地表损坏时跳过该表不动原值，其余表正常导入', () => {
  const storage = createMemoryStorage({ tags: '{broken' });
  const doc = makeDoc({
    users: [{ id: 'u1' }],
    tags: [{ id: 't1' }],
  });
  const result = applyImport(doc, { storage });
  assert.equal(result.tables.users.written, 1);
  assert.equal(result.tables.tags.written, 0);
  assert.ok(result.tables.tags.errors[0].includes('不是有效 JSON'));
  assert.equal(storage.getItem('tags'), '{broken');
});

test('应用：空 storage 不备份；备份记录新表原始值', () => {
  const storage = createMemoryStorage({ users: JSON.stringify([{ id: 'old' }]) });
  const backup = createMemoryStorage();
  const doc = makeDoc({ users: [{ id: 'u1' }], posts: [{ id: 'p1' }] });
  const result = applyImport(doc, { storage, backupStorage: backup });
  // users 有原始值 → 备份；posts 原本不存在 → 无备份键
  assert.deepEqual(result.backupKeys, ['mig:backup:users']);
  assert.equal(backup.getItem('mig:backup:users'), JSON.stringify([{ id: 'old' }]));
});

test('恢复：restoreFromBackup 从备份还原原始数据', () => {
  const storage = createMemoryStorage({ users: JSON.stringify([{ id: 'old' }]) });
  const doc = makeDoc({ users: [{ id: 'u1' }] });
  applyImport(doc, { storage });
  assert.deepEqual(JSON.parse(storage.getItem('users')), [{ id: 'old' }, { id: 'u1' }]);

  const restored = restoreFromBackup('users', storage);
  assert.equal(restored, true);
  assert.deepEqual(JSON.parse(storage.getItem('users')), [{ id: 'old' }]);

  // 无备份键返回 false
  assert.equal(restoreFromBackup('posts', storage), false);
});

test('应用：缺少 storage 抛 TypeError；canApply=false 时不写任何数据', () => {
  assert.throws(() => applyImport(makeDoc({ users: [{ id: 'u1' }] }), {}), TypeError);
  const storage = createMemoryStorage();
  const result = applyImport(makeDoc({ tags: { _malformed: true }, users: [{ id: 'u1' }] }), { storage });
  assert.equal(result.applied, false);
  assert.equal(storage.getItem('users'), null);
});
