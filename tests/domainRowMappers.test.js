import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mapLegacyUserToProfile,
  mapLegacyUserToMembership,
  mapLegacyPostRowToPost,
  mapLegacyPostRowToComments,
  mapLegacyLikesToFavoritePreviews,
  deriveLegacyDisplayRole,
} from '../src/domain/localRowMappers.js';

test('遗留用户 Row 映射为 Profile：废弃凭据/角色/社交字段全部丢弃并记录', () => {
  const row = {
    id: 'demo-user',
    username: '测试用户',
    password: 'password123',
    role: 'user',
    lastLogin: '2026-06-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    email: 'user@example.com',
    phone: '13800138000',
    birthDate: '2000-01-01',
    following: ['demo-admin'],
    followers: [],
    avatar: '/placeholder.svg',
    bio: '本地演示普通用户账号',
  };

  const { profile, droppedFields } = mapLegacyUserToProfile(row);

  assert.equal(profile.id, 'demo-user');
  assert.equal(profile.authUserId, null);
  assert.equal(profile.username, '测试用户');
  assert.equal(profile.displayName, '测试用户');
  assert.equal(profile.isAnonymized, false);
  assert.equal(profile.createdAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(droppedFields.sort(), [
    'birthDate', 'email', 'followers', 'following', 'lastLogin', 'password', 'phone', 'role',
  ].sort());
  // 凭据绝不进入领域模型
  assert.ok(!('password' in profile));
  assert.ok(!('role' in profile));
});

test('遗留用户 Row 缺 id 或非对象时抛 TypeError', () => {
  assert.throws(() => mapLegacyUserToProfile(null), TypeError);
  assert.throws(() => mapLegacyUserToProfile({ username: 'x' }), TypeError);
});

test('username 为空字符串时回退为 user-<id>', () => {
  const { profile } = mapLegacyUserToProfile({ id: 'u1', username: '   ' });
  assert.equal(profile.username, 'user-u1');
  assert.equal(profile.displayName, 'user-u1');
});

test('成员资格映射：存量用户视为 active + invitation 加入', () => {
  const { membership } = mapLegacyUserToMembership({ id: 'u1', createdAt: '2026-02-03T04:05:06.000Z' });
  assert.equal(membership.userId, 'u1');
  assert.equal(membership.status, 'active');
  assert.equal(membership.joinMethod, 'invitation');
  assert.equal(membership.invitationId, null);
  assert.equal(membership.joinedAt, '2026-02-03T04:05:06.000Z');
});

test('文章映射：嵌套 author → authorId 单列，scheduled 降级 draft 不自动发布', () => {
  const row = {
    id: 'p1',
    title: '定时发布的旧文章',
    content: '正文',
    excerpt: '摘要',
    author: { id: 'u1', username: 'admin' },
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-02T00:00:00.000Z',
    status: 'scheduled',
    scheduledAt: '2030-01-01T00:00:00.000Z',
    tags: ['1', '5'],
    likes: ['u2'],
    comments: [],
    views: 3,
    readTime: 5,
    image: 'https://example.invalid/cover.jpg',
    categoryId: 'c1',
  };

  const { post, droppedFields, degradedStatus } = mapLegacyPostRowToPost(row);

  assert.equal(post.authorId, 'u1');
  assert.ok(!('author' in post));
  assert.equal(post.status, 'draft');
  assert.equal(degradedStatus, true);
  assert.equal(post.visibility, 'members');
  assert.equal(post.publishedAt, null);
  assert.equal(post.slug, '定时发布的旧文章-p1');
  assert.equal(post.contentMarkdown, '正文');
  assert.equal(post.coverImagePath, 'https://example.invalid/cover.jpg');
  assert.deepEqual(droppedFields, ['tags', 'likes', 'comments', 'readTime', 'views', 'scheduledAt', 'status:scheduled→draft']);
});

test('文章映射：published 文章保留状态并写入 publishedAt', () => {
  const { post } = mapLegacyPostRowToPost({
    id: 'p2',
    title: '已发布',
    content: '正文',
    author: { id: 'u1', username: 'admin' },
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-04T00:00:00.000Z',
    status: 'published',
  });
  assert.equal(post.status, 'published');
  assert.equal(post.publishedAt, '2026-03-04T00:00:00.000Z');
});

test('文章映射：未知 status 回退 draft 且不标 degraded', () => {
  const { post, degradedStatus } = mapLegacyPostRowToPost({
    id: 'p3', title: 'x', content: 'y', author: { id: 'u1' }, status: 'weird',
  });
  assert.equal(post.status, 'draft');
  assert.equal(degradedStatus, false);
});

test('文章映射：缺作者标识抛错（不猜测归属）', () => {
  assert.throws(
    () => mapLegacyPostRowToPost({ id: 'p4', title: 'x', content: 'y' }),
    /缺少可用的作者标识/
  );
});

test('内嵌评论树映射为独立评论行，作者取 author.id', () => {
  const row = {
    id: 'p1',
    comments: [
      {
        id: 'c1', content: '顶层评论', createdAt: '2026-04-01T00:00:00.000Z',
        author: { id: 'u2', username: 'bob' },
        replies: [{ id: 'c2', content: '一级回复', parentId: 'c1', author: { id: 'u3' }, createdAt: '2026-04-02T00:00:00.000Z' }],
      },
      { id: 'c3', content: '无作者评论，应被跳过' },
    ],
  };

  const { comments } = mapLegacyPostRowToComments(row);
  assert.equal(comments.length, 2);
  assert.deepEqual(
    comments.map((c) => c.id),
    ['c1', 'c2']
  );
  assert.equal(comments[0].postId, 'p1');
  assert.equal(comments[0].authorId, 'u2');
  assert.equal(comments[1].parentId, 'c1');
  assert.equal(comments[1].authorId, 'u3');
  assert.ok(comments.every((c) => c.deletedAt === null));
});

test('comments 字段非数组时记录并忽略', () => {
  const { comments, droppedFields } = mapLegacyPostRowToComments({ id: 'p1', comments: 'oops' });
  assert.equal(comments.length, 0);
  assert.deepEqual(droppedFields, ['comments:非数组，已忽略']);
});

test('点赞数组 → 收藏预览；非字符串 ID 被过滤', () => {
  const previews = mapLegacyLikesToFavoritePreviews({
    id: 'p1', likes: ['u1', 42, '', 'u2'], createdAt: '2026-03-01T00:00:00.000Z',
  });
  assert.deepEqual(previews, [
    { userId: 'u1', postId: 'p1', createdAt: '2026-03-01T00:00:00.000Z' },
    { userId: 'u2', postId: 'p1', createdAt: '2026-03-01T00:00:00.000Z' },
  ]);
});

test('展示角色推导：admin/editor 原样，其余归为 member，不构成授权', () => {
  assert.equal(deriveLegacyDisplayRole({ role: 'admin' }), 'admin');
  assert.equal(deriveLegacyDisplayRole({ role: 'editor' }), 'editor');
  assert.equal(deriveLegacyDisplayRole({ role: 'user' }), 'member');
  assert.equal(deriveLegacyDisplayRole(null), null);
});
