/**
 * CORE-02 本地 adapter：createLocalRepositories
 *
 * 实现契约（src/domain/contracts.ts）的本地版本：数据保存在注入的同步存储
 * （localStorage 兼容接口），可注入内存隔离存储做 contract tests。
 *
 * 安全边界（重复强调，见 contracts.ts 头注释）：
 * - 本 adapter 只验证领域状态、接口和功能契约；
 * - 不提供并发原子性、RLS、跨用户隔离或服务端访问封锁；
 * - 权限判断仅是功能级允许/拒绝（写进测试），不构成生产授权。
 *
 * 存储键：与现有演示数据隔离，使用 lb2: 前缀（second-generation local bundle），
 * 避免触碰旧演示键（users/posts）——旧数据迁移另行任务。
 */

'use strict';

import { createStorageStore } from '../lib/storageStore.js';
import {
  RepositoryError,
  ErrorCode,
  type RepositoryBundle,
  type PostRepository,
  type CommentRepository,
  type FavoriteRepository,
  type MemberRepository,
  type InvitationRepository,
  type TaxonomyRepository,
  type CreatePostInput,
  type UpdatePostInput,
  type CreateCommentInput,
  type CreateInvitationInput,
} from './contracts.ts';
import type { Profile, Membership, Invitation, MemberPermission } from './identity';
import type { Post, Comment, Favorite, Category, Tag } from './content';

/** localStorage 兼容的最小存储接口（与 storageStore.js 约定一致） */
interface SyncStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEYS = Object.freeze({
  PROFILES: 'lb2:profiles',
  MEMBERSHIPS: 'lb2:memberships',
  PERMISSIONS: 'lb2:member_permissions',
  INVITATIONS: 'lb2:invitations',
  POSTS: 'lb2:posts',
  COMMENTS: 'lb2:comments',
  FAVORITES: 'lb2:favorites',
  CATEGORIES: 'lb2:categories',
  TAGS: 'lb2:tags',
});

const nowIso = () => new Date().toISOString();

/**
 * 本地存储行：storageStore 按 id 定位记录，而 Membership/MemberPermission/Favorite
 * 的领域主键是复合键/自然键。存储行类型在领域模型上加 id 字段（值取复合键拼接），
 * 不污染领域模型定义。
 */
type StoredRow<T> = T & { id: string };

const fail = (code: keyof typeof ErrorCode | import('./contracts.ts').ErrorCodeValue, message: string): never => {
  // 接受枚举键（大写）或错误码值（小写），统一转为值
  const resolved = code in ErrorCode ? ErrorCode[code as keyof typeof ErrorCode] : (code as import('./contracts.ts').ErrorCodeValue);
  throw new RepositoryError(resolved, message);
};

const requireString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('validation', `${field} 不能为空`);
  }
  return (value as string).trim();
};

const slugify = (title: string, id: string): string => {
  const base = title
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return base ? `${base}-${id}` : `post-${id}`;
};

const computeExcerpt = (markdown: string): string => {
  const plain = markdown.replace(/[#>*`]+/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > 120 ? `${plain.slice(0, 117)}...` : plain;
};

/**
 * 创建本地 Repository 集合。
 * @param options.storage  数据存储（默认全局 localStorage）
 * @param options.idFactory ID 生成器（默认递增时间戳+随机；测试可注入确定性生成器）
 */
export const createLocalRepositories = (options: { storage?: SyncStorageLike; idFactory?: () => string } = {}): RepositoryBundle => {
  const storage = options.storage ?? (globalThis.localStorage as SyncStorageLike);
  const store = createStorageStore(storage);
  const nextId =
    options.idFactory ??
    (() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

  /* ---------------- posts ---------------- */

  const postRepository: PostRepository = {
    async getById(postId) {
      const post = store.getById<Post>(KEYS.POSTS, postId);
      // 软删除文章视为不存在（30 天恢复期的读取走专门的恢复流程，不在通用契约中）
      return post && post.deletedAt === null ? post : null;
    },

    async list() {
      return store
        .getAll<Post>(KEYS.POSTS)
        .filter((p) => p.deletedAt === null && p.status !== 'draft')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async listByAuthor(authorId) {
      return store
        .getAll<Post>(KEYS.POSTS)
        .filter((p) => p.authorId === authorId && p.deletedAt === null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async create(callerId, input: CreatePostInput) {
      const authorId = requireString(callerId, 'callerId');
      const title = requireString(input.title, 'title');
      const contentMarkdown = requireString(input.contentMarkdown, 'contentMarkdown');
      if (input.categoryId && !store.getById<Category>(KEYS.CATEGORIES, input.categoryId)) {
        fail('validation', `分类 ${input.categoryId} 不存在`);
      }
      const id = nextId();
      const timestamp = nowIso();
      const status = input.status ?? 'draft';
      const post: Post = {
        id,
        authorId,
        title,
        slug: slugify(title, id),
        contentMarkdown,
        excerpt: input.excerpt ?? computeExcerpt(contentMarkdown),
        categoryId: input.categoryId ?? null,
        coverImagePath: null,
        status,
        visibility: 'members',
        publishedAt: status === 'published' ? timestamp : null,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
      };
      store.create<Post>(KEYS.POSTS, post);
      return post;
    },

    async update(callerId, postId, input: UpdatePostInput) {
      const existing = store.getById<Post>(KEYS.POSTS, postId);
      if (!existing || existing.deletedAt !== null) fail('not_found', `文章 ${postId} 不存在`);
      if (existing.authorId !== callerId) fail('forbidden', '只有作者本人可以更新文章');

      if (input.categoryId && !store.getById<Category>(KEYS.CATEGORIES, input.categoryId)) {
        fail('validation', `分类 ${input.categoryId} 不存在`);
      }
      const patch: Partial<Post> = {};
      if (input.title !== undefined) {
        patch.title = requireString(input.title, 'title');
        patch.slug = slugify(patch.title, existing.id);
      }
      if (input.contentMarkdown !== undefined) {
        patch.contentMarkdown = requireString(input.contentMarkdown, 'contentMarkdown');
      }
      if (input.excerpt !== undefined) patch.excerpt = input.excerpt;
      if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
      if (input.status !== undefined) {
        patch.status = input.status;
        patch.publishedAt =
          input.status === 'published' ? existing.publishedAt ?? nowIso() : existing.publishedAt;
      }
      patch.updatedAt = nowIso();
      const updated = store.update<Post>(KEYS.POSTS, postId, patch);
      return updated!;
    },

    async softDelete(callerId, postId) {
      const existing = store.getById<Post>(KEYS.POSTS, postId);
      if (!existing || existing.deletedAt !== null) fail('not_found', `文章 ${postId} 不存在`);
      if (existing.authorId !== callerId) fail('forbidden', '只有作者本人可以删除文章');
      const updated = store.update<Post>(KEYS.POSTS, postId, { deletedAt: nowIso() });
      return updated!;
    },
  };

  /* ---------------- comments ---------------- */

  const commentRepository: CommentRepository = {
    async listByPost(postId) {
      return store
        .getAll<Comment>(KEYS.COMMENTS)
        .filter((c) => c.postId === postId && c.deletedAt === null)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async create(callerId, input: CreateCommentInput) {
      const authorId = requireString(callerId, 'callerId');
      const postId = requireString(input.postId, 'postId');
      const content = requireString(input.content, 'content');
      const post = store.getById<Post>(KEYS.POSTS, postId);
      if (!post || post.deletedAt !== null) fail('not_found', `文章 ${postId} 不存在`);

      let parentId: string | null = null;
      if (input.parentId) {
        const parent = store.getById<Comment>(KEYS.COMMENTS, input.parentId);
        if (!parent || parent.deletedAt !== null || parent.postId !== postId) {
          fail('validation', '父评论不存在或不属于同一文章');
        }
        if (parent.parentId !== null) {
          fail('validation', '评论最多一级回复');
        }
        parentId = parent.id;
      }

      const timestamp = nowIso();
      const comment: Comment = {
        id: nextId(),
        postId,
        authorId,
        parentId,
        content,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
      };
      store.create<Comment>(KEYS.COMMENTS, comment);
      return comment;
    },

    async softDelete(callerId, commentId) {
      const existing = store.getById<Comment>(KEYS.COMMENTS, commentId);
      if (!existing || existing.deletedAt !== null) fail('not_found', `评论 ${commentId} 不存在`);
      if (existing.authorId !== callerId) fail('forbidden', '只有评论作者本人可以删除评论');
      const updated = store.update<Comment>(KEYS.COMMENTS, commentId, {
        deletedAt: nowIso(),
        updatedAt: nowIso(),
      });
      return updated!;
    },
  };

  /* ---------------- favorites ---------------- */

  const favoriteRepository: FavoriteRepository = {
    async listByUser(userId) {
      return store
        .getAll<Favorite>(KEYS.FAVORITES)
        .filter((f) => f.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async add(userId, postId) {
      const existing = store
        .getAll<Favorite>(KEYS.FAVORITES)
        .find((f) => f.userId === userId && f.postId === postId);
      if (existing) return existing;
      // id 取复合键拼接：模拟 favorites 以 (user_id, post_id) 为复合主键
      const favorite: Favorite & { id: string } = {
        id: `${userId}::${postId}`,
        userId,
        postId,
        createdAt: nowIso(),
      };
      store.create<StoredRow<Favorite>>(KEYS.FAVORITES, favorite);
      return favorite;
    },

    async remove(userId, postId) {
      const existing = store
        .getAll<Favorite>(KEYS.FAVORITES)
        .find((f) => f.userId === userId && f.postId === postId);
      if (!existing) return false;
      return store.remove<Favorite>(KEYS.FAVORITES, existing.id);
    },

    async has(userId, postId) {
      return store
        .getAll<Favorite>(KEYS.FAVORITES)
        .some((f) => f.userId === userId && f.postId === postId);
    },
  };

  /* ---------------- members ---------------- */

  const memberRepository: MemberRepository = {
    async getMembership(userId) {
      return store
        .getAll<Membership>(KEYS.MEMBERSHIPS)
        .find((m) => m.userId === userId) ?? null;
    },

    async getProfile(userId) {
      return store.getById<Profile>(KEYS.PROFILES, userId);
    },

    async listProfiles() {
      return store.getAll<Profile>(KEYS.PROFILES);
    },

    async updateOwnProfile(callerId, userId, patch) {
      if (callerId !== userId) fail('forbidden', '只能更新本人的资料');
      const existing = store.getById<Profile>(KEYS.PROFILES, userId);
      if (!existing) fail('not_found', `资料 ${userId} 不存在`);
      if (existing.isAnonymized) fail('forbidden', '已注销资料不可更新');
      const updated = store.update<Profile>(KEYS.PROFILES, userId, {
        displayName: patch.displayName ?? existing.displayName,
        avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : existing.avatarUrl,
        bio: patch.bio !== undefined ? patch.bio : existing.bio,
        updatedAt: nowIso(),
      });
      return updated!;
    },

    async grantPermission(userId, permissionCode, grantedBy) {
      if (!store.getById<Profile>(KEYS.PROFILES, userId)) fail('not_found', `用户 ${userId} 不存在`);
      const active = store
        .getAll<MemberPermission>(KEYS.PERMISSIONS)
        .find((p) => p.userId === userId && p.permissionCode === permissionCode && p.isActive);
      if (active) return active;
      const permission: StoredRow<MemberPermission> = {
        // id 取复合键拼接：模拟 member_permissions 以 (user_id, permission_code) 唯一
        id: `${userId}::${permissionCode}`,
        userId,
        permissionCode,
        isActive: true,
        grantedBy,
        grantedAt: nowIso(),
        grantSource: 'admin_grant',
        revokedBy: null,
        revokedAt: null,
        revokeReason: null,
      };
      store.create<StoredRow<MemberPermission>>(KEYS.PERMISSIONS, permission);
      return permission;
    },

    async revokePermission(userId, permissionCode, revokedBy) {
      const active = store
        .getAll<MemberPermission>(KEYS.PERMISSIONS)
        .find((p) => p.userId === userId && p.permissionCode === permissionCode && p.isActive);
      if (!active) fail('not_found', `用户 ${userId} 没有 ${permissionCode} 的活跃授权`);
      store.update<MemberPermission>(KEYS.PERMISSIONS, active.id, {
        isActive: false,
        revokedBy,
        revokedAt: nowIso(),
      });
    },

    async listActivePermissions(userId) {
      return store
        .getAll<MemberPermission>(KEYS.PERMISSIONS)
        .filter((p) => p.userId === userId && p.isActive);
    },
  };

  /* ---------------- invitations ---------------- */

  const invitationRepository: InvitationRepository = {
    async getById(invitationId) {
      return store.getById<Invitation>(KEYS.INVITATIONS, invitationId);
    },

    async list() {
      return store.getAll<Invitation>(KEYS.INVITATIONS);
    },

    async create(callerId, input: CreateInvitationInput) {
      const createdBy = requireString(callerId, 'callerId');
      const tokenHash = requireString(input.tokenHash, 'tokenHash');
      if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
        fail('validation', 'tokenHash 必须是 64 位小写十六进制摘要');
      }
      const expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) fail('validation', 'expiresAt 必须是有效时间');
      if (expiresAt.getTime() <= Date.now()) fail('validation', 'expiresAt 必须晚于当前时间');
      if (store
        .getAll<Invitation>(KEYS.INVITATIONS)
        .some((inv) => inv.tokenHash === tokenHash)) {
        fail('conflict', 'tokenHash 已存在');
      }

      const invitation: Invitation = {
        id: nextId(),
        tokenHash,
        createdBy,
        bindingMode: 'verified_primary_contact',
        boundContactType: input.boundContactType ?? 'email',
        boundContactHash: input.boundContactHash ?? null,
        expiresAt: expiresAt.toISOString(),
        claimedBy: null,
        claimedAt: null,
        revokedBy: null,
        revokedAt: null,
        expiredAt: null,
        note: input.note ?? null,
        createdAt: nowIso(),
      };
      store.create<Invitation>(KEYS.INVITATIONS, invitation);
      return invitation;
    },

    async claim(callerId, input) {
      const caller = requireString(callerId, 'callerId');
      const tokenHash = requireString(input.tokenHash, 'tokenHash');
      const invitation = store.getById<Invitation>(KEYS.INVITATIONS, input.invitationId);
      if (!invitation) fail('not_found', `邀请 ${input.invitationId} 不存在`);

      // 状态机：pending → claimed；revoked/expired/过期时间均拒绝
      if (invitation.revokedAt !== null) fail('conflict', '邀请已撤销');
      if (invitation.expiredAt !== null) fail('conflict', '邀请已过期标记');
      if (invitation.claimedAt !== null) fail('conflict', '邀请已被领取');
      if (new Date(invitation.expiresAt).getTime() <= Date.now()) fail('conflict', '邀请已过有效期');
      if (invitation.tokenHash !== tokenHash) fail('forbidden', '邀请凭证不匹配');

      const timestamp = nowIso();
      const claimedInvitation = store.update<Invitation>(KEYS.INVITATIONS, invitation.id, {
        claimedBy: caller,
        claimedAt: timestamp,
        // 终态清除联系方式 HMAC（本地 adapter 同样遵守）
        boundContactHash: null,
      })!;

      // 领取副作用：确保成员身份 + 成员关系 + 默认授予 publish_posts（功能级，不构成安全授权）
      // 领取者若无 Profile，创建最小资料行（模拟「邀请成功在同一事务创建/激活成员」的功能语义）
      if (!(await memberRepository.getProfile(caller))) {
        const minimalProfile: Profile = {
          id: caller,
          authUserId: null,
          username: `member-${caller.slice(0, 8)}`,
          displayName: `成员 ${caller.slice(0, 8)}`,
          avatarUrl: null,
          bio: null,
          directoryVisible: true,
          isAnonymized: false,
          anonymizedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        store.create<Profile>(KEYS.PROFILES, minimalProfile);
      }
      let membership = await memberRepository.getMembership(caller);
      if (!membership) {
        // id 与 userId 同值：模拟 community_memberships 以 user_id 为主键的一对一关系
        const newMembership: StoredRow<Membership> = {
          id: caller,
          userId: caller,
          status: 'active',
          joinMethod: 'invitation',
          invitationId: invitation.id,
          joinedAt: timestamp,
          updatedAt: timestamp,
        };
        store.create<StoredRow<Membership>>(KEYS.MEMBERSHIPS, newMembership);
        membership = newMembership;
      }
      await memberRepository.grantPermission(caller, 'publish_posts', 'system');

      const permissions = await memberRepository.listActivePermissions(caller);
      return { invitation: claimedInvitation, membership, permissions };
    },

    async revoke(callerId, invitationId) {
      const invitation = store.getById<Invitation>(KEYS.INVITATIONS, invitationId);
      if (!invitation) fail('not_found', `邀请 ${invitationId} 不存在`);
      if (invitation.revokedAt !== null) fail('conflict', '邀请已撤销');
      if (invitation.claimedAt !== null) fail('conflict', '邀请已被领取，不可撤销');

      const updated = store.update<Invitation>(KEYS.INVITATIONS, invitationId, {
        revokedBy: callerId,
        revokedAt: nowIso(),
        boundContactHash: null,
      })!;
      return updated;
    },
  };

  /* ---------------- taxonomy（只读） ---------------- */

  const taxonomyRepository: TaxonomyRepository = {
    async listCategories() {
      return store.getAll<Category>(KEYS.CATEGORIES);
    },
    async listTags() {
      return store.getAll<Tag>(KEYS.TAGS);
    },
  };

  return {
    posts: postRepository,
    comments: commentRepository,
    favorites: favoriteRepository,
    members: memberRepository,
    invitations: invitationRepository,
    taxonomy: taxonomyRepository,
  };
};

export default createLocalRepositories;
