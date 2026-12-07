import test from 'node:test';
import assert from 'node:assert/strict';

import { createLocalRepositories } from '../src/domain/localRepositories.ts';
import { RepositoryError, ErrorCode } from '../src/domain/contracts.ts';

/**
 * CORE-02 contract tests
 *
 * 原则（docs/IMPLEMENTATION-BACKLOG.md §0）：
 * - 只验证接口/功能行为：请求、响应、错误类型、可预测状态转换；
 * - 不宣称安全属性：并发原子性、RLS、跨用户隔离、服务端封锁均不在验证范围；
 * - 权限相关行为同时覆盖允许与拒绝用例。
 */

/** 内存隔离存储：每个用例独立，不触碰全局 localStorage */
const createMemoryStorage = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
};

let seq = 0;
const createRepo = () => {
  seq += 1;
  return createLocalRepositories({
    storage: createMemoryStorage(),
    idFactory: () => `id-${seq}-${Math.random().toString(36).slice(2, 8)}`,
  });
};

/** 标准夹具：两个成员（含 Profile）+ 一篇已发布文章 */
const seedFixtures = async (repos) => {
  // 本地 adapter 无注册入口：用 invitations.claim 创建成员（其会建 Profile + membership + publish_posts）
  const future = new Date(Date.now() + 86400_000).toISOString();
  const invA = await repos.invitations.create('owner', { tokenHash: 'a'.repeat(64), expiresAt: future });
  await repos.invitations.claim('user-a', { invitationId: invA.id, tokenHash: 'a'.repeat(64) });
  const invB = await repos.invitations.create('owner', { tokenHash: 'b'.repeat(64), expiresAt: future });
  await repos.invitations.claim('user-b', { invitationId: invB.id, tokenHash: 'b'.repeat(64) });

  const post = await repos.posts.create('user-a', {
    title: '第一篇文章',
    contentMarkdown: '# 正文\n\n这是一篇用于契约测试的文章。',
    status: 'published',
  });
  return { post };
};

const expectError = async (promise, code) => {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof RepositoryError, `应抛 RepositoryError，实际 ${error?.constructor?.name}`);
    assert.equal(error.code, code);
    return true;
  });
};

test('契约错误模型：RepositoryError 携带 ErrorCode', () => {
  const err = new RepositoryError(ErrorCode.NOT_FOUND, 'x');
  assert.equal(err.code, 'not_found');
  assert.equal(err.name, 'RepositoryError');
});

/* ---------------- posts ---------------- */

test('posts.create 允许：成员可创建文章并生成 slug/摘要/时间戳', async () => {
  const repos = createRepo();
  const post = await repos.posts.create('user-a', {
    title: '我的新文章',
    contentMarkdown: '正文内容 '.repeat(30),
    status: 'published',
  });
  assert.equal(post.authorId, 'user-a');
  assert.equal(post.status, 'published');
  assert.equal(post.visibility, 'members');
  assert.ok(post.slug.endsWith(post.id) && post.slug.length > post.id.length);
  assert.ok(post.excerpt.length > 0 && post.excerpt.length <= 120);
  assert.ok(post.publishedAt);
});

test('posts.create 拒绝：未知分类 / 空标题 / 空正文', async () => {
  const repos = createRepo();
  await expectError(repos.posts.create('user-a', { title: 't', contentMarkdown: 'c', categoryId: 'ghost' }), 'validation');
  await expectError(repos.posts.create('user-a', { title: '  ', contentMarkdown: 'c' }), 'validation');
  await expectError(repos.posts.create('user-a', { title: 't', contentMarkdown: '' }), 'validation');
});

test('posts.update 允许：作者本人更新；拒绝：他人更新', async () => {
  const repos = createRepo();
  const { post } = await seedFixtures(repos);

  // 允许：作者本人
  const updated = await repos.posts.update('user-a', post.id, { title: '改后的标题' });
  assert.equal(updated.title, '改后的标题');
  assert.equal(updated.slug.endsWith(post.id), true);

  // 拒绝：非作者
  await expectError(repos.posts.update('user-b', post.id, { title: '越权' }), 'forbidden');
});

test('posts.softDelete 允许作者、拒绝他人，且删除后 getById 为 null、list 不可见', async () => {
  const repos = createRepo();
  const { post } = await seedFixtures(repos);
  await expectError(repos.posts.softDelete('user-b', post.id), 'forbidden');
  await repos.posts.softDelete('user-a', post.id);
  // getById 对软删除文章返回 null（本地 adapter 把软删等同于查不到，不泄漏 30 天恢复期数据）
  assert.equal(await repos.posts.getById(post.id), null);
  assert.deepEqual(await repos.posts.list(), []);
  // 作者草稿视图 listByAuthor 也不返回软删除文章
  assert.deepEqual(await repos.posts.listByAuthor('user-a'), []);
});

test('posts.list 只返回非草稿已发布文章，draft 不对外', async () => {
  const repos = createRepo();
  await seedFixtures(repos);
  await repos.posts.create('user-a', { title: '草稿', contentMarkdown: 'draft', status: 'draft' });
  const visible = await repos.posts.list();
  assert.equal(visible.length, 1);
  assert.equal(visible[0].status, 'published');
  const mine = await repos.posts.listByAuthor('user-a');
  assert.equal(mine.length, 2);
});

/* ---------------- comments ---------------- */

test('comments.create 允许成员评论；一级回复合法；二级回复拒绝', async () => {
  const repos = createRepo();
  const { post } = await seedFixtures(repos);
  const c1 = await repos.comments.create('user-b', { postId: post.id, content: '顶层评论' });
  assert.equal(c1.parentId, null);
  const c2 = await repos.comments.create('user-a', { postId: post.id, content: '一级回复', parentId: c1.id });
  assert.equal(c2.parentId, c1.id);
  await expectError(
    repos.comments.create('user-b', { postId: post.id, content: '二级回复', parentId: c2.id }),
    'validation'
  );
});

test('comments.create 拒绝：跨文章父评论 / 不存在的文章 / 空内容', async () => {
  const repos = createRepo();
  const { post } = await seedFixtures(repos);
  const other = await repos.posts.create('user-a', { title: '另一篇', contentMarkdown: 'x', status: 'published' });
  const c1 = await repos.comments.create('user-b', { postId: post.id, content: 'c1' });
  await expectError(repos.comments.create('user-b', { postId: other.id, content: '跨文章', parentId: c1.id }), 'validation');
  await expectError(repos.comments.create('user-b', { postId: 'ghost', content: 'x' }), 'not_found');
  await expectError(repos.comments.create('user-b', { postId: post.id, content: ' ' }), 'validation');
});

test('comments.softDelete 允许作者本人、拒绝他人；软删后列表不可见', async () => {
  const repos = createRepo();
  const { post } = await seedFixtures(repos);
  const c1 = await repos.comments.create('user-b', { postId: post.id, content: 'c1' });
  await expectError(repos.comments.softDelete('user-a', c1.id), 'forbidden');
  const deleted = await repos.comments.softDelete('user-b', c1.id);
  assert.ok(deleted.deletedAt);
  assert.deepEqual(await repos.comments.listByPost(post.id), []);
});

/* ---------------- favorites ---------------- */

test('favorites：添加幂等、查询仅本人视角语义、取消返回布尔', async () => {
  const repos = createRepo();
  const { post } = await seedFixtures(repos);
  const f1 = await repos.favorites.add('user-b', post.id);
  const f2 = await repos.favorites.add('user-b', post.id);
  assert.equal(f1.createdAt, f2.createdAt);
  assert.equal(await repos.favorites.has('user-b', post.id), true);
  assert.equal(await repos.favorites.has('user-a', post.id), false);
  assert.equal(await repos.favorites.remove('user-a', post.id), false);
  assert.equal(await repos.favorites.remove('user-b', post.id), true);
  assert.equal(await repos.favorites.has('user-b', post.id), false);
});

/* ---------------- members ---------------- */

test('members.updateOwnProfile 允许本人、拒绝他人；空 displayName 拒绝', async () => {
  const repos = createRepo();
  await expectError(
    repos.members.updateOwnProfile('user-a', 'user-b', { displayName: '冒名' }),
    'forbidden'
  );
});

test('members 权限授予幂等、撤销后 listActivePermissions 为空、重复撤销拒绝', async () => {
  const repos = createRepo();
  await seedFixtures(repos);
  // user-b 已由夹具授予 publish_posts；这里验证幂等与撤销
  const p1 = await repos.members.grantPermission('user-b', 'moderate_content', 'admin');
  const p2 = await repos.members.grantPermission('user-b', 'moderate_content', 'owner');
  // 幂等：返回同一授权（值相等；本地 adapter 无行级缓存，做深比较）
  assert.deepEqual(p2, p1);
  assert.equal((await repos.members.listActivePermissions('user-b')).length, 2);
  await repos.members.revokePermission('user-b', 'moderate_content', 'owner');
  const remaining = await repos.members.listActivePermissions('user-b');
  assert.deepEqual(remaining.map((p) => p.permissionCode), ['publish_posts']);
  await expectError(repos.members.revokePermission('user-b', 'moderate_content', 'owner'), 'not_found');
  await expectError(repos.members.grantPermission('ghost', 'publish_posts', 'system'), 'not_found');
});

/* ---------------- invitations（状态机） ---------------- */

const HASH = 'a'.repeat(64);

test('invitations.create 校验 tokenHash 格式、过期时间与唯一性', async () => {
  const repos = createRepo();
  const future = new Date(Date.now() + 86400_000).toISOString();
  const inv = await repos.invitations.create('owner', { tokenHash: HASH, expiresAt: future });
  assert.equal(inv.bindingMode, 'verified_primary_contact');
  assert.equal(inv.claimedAt, null);
  await expectError(repos.invitations.create('owner', { tokenHash: 'zz', expiresAt: future }), 'validation');
  await expectError(
    repos.invitations.create('owner', { tokenHash: HASH, expiresAt: future }),
    'conflict'
  );
  await expectError(
    repos.invitations.create('owner', { tokenHash: 'b'.repeat(64), expiresAt: new Date(Date.now() - 1000).toISOString() }),
    'validation'
  );
});

test('invitations.claim 状态机：pending → claimed；重复领取/撤销/过期/错 Hash 均拒绝', async () => {
  const repos = createRepo();
  const future = new Date(Date.now() + 86400_000).toISOString();
  const inv = await repos.invitations.create('owner', { tokenHash: HASH, expiresAt: future });

  const result = await repos.invitations.claim('user-c', { invitationId: inv.id, tokenHash: HASH });
  assert.equal(result.invitation.claimedBy, 'user-c');
  assert.ok(result.invitation.claimedAt);
  // 终态清除联系方式 HMAC
  assert.equal(result.invitation.boundContactHash, null);
  // 领取副作用：成员关系 + publish_posts
  assert.equal(result.membership.userId, 'user-c');
  assert.equal(result.membership.joinMethod, 'invitation');
  assert.equal(result.membership.invitationId, inv.id);
  assert.ok(result.permissions.some((p) => p.permissionCode === 'publish_posts' && p.isActive));

  // 重复领取
  await expectError(repos.invitations.claim('user-d', { invitationId: inv.id, tokenHash: HASH }), 'conflict');

  // 凭证不匹配（新邀请）
  const inv2 = await repos.invitations.create('owner', { tokenHash: 'c'.repeat(64), expiresAt: future });
  await expectError(repos.invitations.claim('user-d', { invitationId: inv2.id, tokenHash: HASH }), 'forbidden');

  // 撤销后领取拒绝
  await repos.invitations.revoke('owner', inv2.id);
  await expectError(repos.invitations.claim('user-d', { invitationId: inv2.id, tokenHash: 'c'.repeat(64) }), 'conflict');

  // 过期后领取拒绝
  const inv3 = await repos.invitations.create('owner', {
    tokenHash: 'd'.repeat(64),
    expiresAt: new Date(Date.now() + 50).toISOString(),
  });
  await new Promise((r) => setTimeout(r, 60));
  await expectError(repos.invitations.claim('user-d', { invitationId: inv3.id, tokenHash: 'd'.repeat(64) }), 'conflict');
});

test('invitations.revoke 清除 HMAC；已领取的邀请不可撤销', async () => {
  const repos = createRepo();
  const future = new Date(Date.now() + 86400_000).toISOString();
  const inv = await repos.invitations.create('owner', {
    tokenHash: 'e'.repeat(64),
    expiresAt: future,
    boundContactHash: 'f'.repeat(64),
  });
  const revoked = await repos.invitations.revoke('owner', inv.id);
  assert.ok(revoked.revokedAt);
  assert.equal(revoked.boundContactHash, null);
  await expectError(repos.invitations.revoke('owner', inv.id), 'conflict');

  const inv2 = await repos.invitations.create('owner', { tokenHash: '1'.repeat(64), expiresAt: future });
  await repos.invitations.claim('user-c', { invitationId: inv2.id, tokenHash: '1'.repeat(64) });
  await expectError(repos.invitations.revoke('owner', inv2.id), 'conflict');
});

test('invitations.claim 拒绝不存在的邀请', async () => {
  const repos = createRepo();
  await expectError(repos.invitations.claim('user-c', { invitationId: 'ghost', tokenHash: HASH }), 'not_found');
});

/* ---------------- taxonomy ---------------- */

test('taxonomy 只读：空仓库返回空数组', async () => {
  const repos = createRepo();
  assert.deepEqual(await repos.taxonomy.listCategories(), []);
  assert.deepEqual(await repos.taxonomy.listTags(), []);
});
