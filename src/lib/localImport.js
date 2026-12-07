/**
 * 本地数据幂等导入（MIG-02）
 *
 * 依据：docs/IMPLEMENTATION-BACKLOG.md MIG-02——
 * - 预览、冲突报告、逐条错误、幂等导入；
 * - 默认 draft 语义适用于文章（scheduled→draft 保留原计划时间信息在报告中）；
 * - 失败可重试；保留原始副本；绝不自动清空/覆盖 localStorage 中与导入无关的数据。
 *
 * 两阶段设计：
 * 1) previewImport(document, storage) —— 纯只读，返回逐表冲突/新增/错误报告；
 * 2) applyImport(preview, {storage, backupStorage}) —— 按「跳过冲突」策略写入，
 *    写前把被修改键的原始值备份到 backupStorage（默认同 storage 的 mig:backup:* 键）；
 *    任何一条写入失败即中止并保留已写入部分（可重试：重跑 applyImport 幂等补齐）。
 *
 * 幂等语义：同一文档重复导入，第二次全部命中「已存在跳过」，存储内容不变。
 */

'use strict';

const LEGACY_KEYS = ['users', 'posts', 'categories', 'tags', 'settings', 'activity_logs', 'notifications', 'messages'];

const isMalformed = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && value._malformed === true;

const rowId = (row) => (row && typeof row === 'object' && typeof row.id === 'string' ? row.id : null);

/**
 * 预览导入：只读，不改任何数据。
 * @returns {object} 报告 { canApply, tables: { [key]: { kind, total, adds, conflicts, errors, scheduledToDraft } } }
 */
export const previewImport = (document, storage) => {
  const report = {
    canApply: false,
    reason: null,
    tables: {},
    scheduledToDraft: [],
  };

  if (!document || typeof document !== 'object') {
    report.reason = '导入文件不是有效的 JSON 对象';
    return report;
  }
  if (document.format !== 'mig.v1') {
    report.reason = `不支持的导出格式：${document.format ?? '未知'}（期望 mig.v1）`;
    return report;
  }
  if (!document.tables || typeof document.tables !== 'object') {
    report.reason = '导出文档缺少 tables 字段';
    return report;
  }

  for (const [key, value] of Object.entries(document.tables)) {
    const entry = { kind: 'table', total: 0, adds: 0, conflicts: 0, errors: [] };

    if (isMalformed(value)) {
      entry.kind = 'malformed';
      entry.errors.push('导出时该表已损坏（原样保留，未导入）');
      report.tables[key] = entry;
      continue;
    }
    if (!Array.isArray(value)) {
      entry.kind = 'malformed';
      entry.errors.push('表数据不是数组');
      report.tables[key] = entry;
      continue;
    }

    entry.total = value.length;
    const existingRaw = storage.getItem(key);
    let existingIds = new Set();
    if (existingRaw !== null) {
      try {
        const parsed = JSON.parse(existingRaw);
        if (Array.isArray(parsed)) {
          existingIds = new Set(parsed.map(rowId).filter(Boolean));
        } else {
          entry.errors.push('本地现有数据不是数组；该表跳过导入（原始数据未动）');
          report.tables[key] = entry;
          continue;
        }
      } catch {
        entry.errors.push('本地现有数据不是有效 JSON；该表跳过导入（原始数据未动）');
        report.tables[key] = entry;
        continue;
      }
    }

    for (const row of value) {
      const id = rowId(row);
      if (id === null) {
        entry.errors.push(`存在缺少 id 的记录：${JSON.stringify(row).slice(0, 60)}`);
        continue;
      }
      if (existingIds.has(id)) {
        entry.conflicts += 1;
      } else {
        entry.adds += 1;
      }
      // scheduled→draft 迁移映射：报告原计划时间，导入时按 draft 写入
      if (key === 'posts' && row.status === 'scheduled') {
        report.scheduledToDraft.push({
          id,
          title: row.title ?? '(无标题)',
          scheduledAt: row.scheduledAt ?? null,
        });
      }
    }

    report.tables[key] = entry;
  }

  const totalAdds = Object.values(report.tables).reduce((sum, t) => sum + (t.adds || 0), 0);
  const blockingErrors = Object.entries(report.tables).filter(([, t]) => t.kind === 'malformed');
  report.canApply = totalAdds > 0 && blockingErrors.length === 0;
  if (!report.canApply && !report.reason) {
    report.reason =
      totalAdds === 0
        ? '没有可新增的记录（全部冲突或为空）'
        : '存在损坏表，已阻止导入；请修正导出文件后重试';
  }
  return report;
};

/**
 * 应用导入：按预览报告逐表写入新增记录（冲突跳过）。
 * @param {object} document mig.v1 导出文档
 * @param {object} options.storage 目标存储
 * @param {object} options.backupStorage 备份存储（默认与 storage 相同；备份键 mig:backup:<key>，绝不覆盖已有备份）
 * @returns {object} 结果 { applied, tables: { [key]: { written, skipped, errors } }, backupKeys }
 */
export const applyImport = (document, options = {}) => {
  const storage = options.storage;
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new TypeError('applyImport: 必须提供可写入的 storage');
  }
  const backupStorage = options.backupStorage ?? storage;
  const preview = previewImport(document, storage);
  const result = { applied: false, tables: {}, backupKeys: [] };

  if (!preview.canApply) {
    result.tables = Object.fromEntries(
      Object.entries(preview.tables).map(([k, t]) => [
        k,
        { written: 0, skipped: t.kind === 'table' ? t.conflicts : 0, errors: t.errors ?? [] },
      ])
    );
    return result;
  }

  for (const [key, entry] of Object.entries(preview.tables)) {
    const tableResult = { written: 0, skipped: 0, errors: [] };
    if (entry.kind !== 'table' || entry.adds === 0) {
      // 早退表保留预览阶段的错误与冲突数，保证 applyImport 的报告与 preview 一致
      tableResult.errors = entry.errors ?? [];
      tableResult.skipped = entry.kind === 'table' ? entry.conflicts : 0;
      result.tables[key] = tableResult;
      continue;
    }

    // 写前备份原始值（绝不覆盖已有备份；第一次导入才有意义）
    const backupKey = `mig:backup:${key}`;
    if (backupStorage.getItem(backupKey) === null) {
      const original = storage.getItem(key);
      if (original !== null) {
        backupStorage.setItem(backupKey, original);
        result.backupKeys.push(backupKey);
      }
    }

    let rows = [];
    const existingRaw = storage.getItem(key);
    if (existingRaw !== null) {
      try {
        const parsed = JSON.parse(existingRaw);
        if (Array.isArray(parsed)) rows = parsed;
      } catch {
        tableResult.errors.push('本地现有数据损坏；该表跳过（原始数据未动）');
        result.tables[key] = tableResult;
        continue;
      }
    }
    const existingIds = new Set(rows.map(rowId).filter(Boolean));

    for (const row of document.tables[key]) {
      const id = rowId(row);
      if (id === null) {
        tableResult.errors.push('记录缺少 id，跳过');
        continue;
      }
      if (existingIds.has(id)) {
        tableResult.skipped += 1;
        continue;
      }
      // scheduled → draft（MIG-02 规定：不自动变 published，保留信息在报告里）
      const writeRow = row.status === 'scheduled' ? { ...row, status: 'draft' } : row;
      rows.push(writeRow);
      existingIds.add(id);
      tableResult.written += 1;
    }

    if (tableResult.written > 0) {
      try {
        storage.setItem(key, JSON.stringify(rows));
        tableResult.appliedKey = key;
      } catch (error) {
        // 写回失败：该表保持原值（未写回），可重试
        tableResult.errors.push(`写回失败：${error?.message ?? error}`);
        tableResult.written = 0;
      }
    }
    result.tables[key] = tableResult;
  }

  result.applied = Object.values(result.tables).some((t) => t.written > 0);
  return result;
};

/**
 * 从备份恢复某表原始数据（MIG-02「失败可重试/保留原始副本」的撤销路径）。
 * @returns {boolean} 是否执行了恢复
 */
export const restoreFromBackup = (key, storage, backupStorage = storage) => {
  const backupKey = `mig:backup:${key}`;
  const raw = backupStorage.getItem(backupKey);
  if (raw === null) return false;
  storage.setItem(key, raw);
  return true;
};
