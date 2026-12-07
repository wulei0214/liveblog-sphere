/**
 * Repository 显式契约（CORE-02）
 *
 * 依据：docs/IMPLEMENTATION-BACKLOG.md CORE-02、docs/REFACTOR-ROADMAP.md §5 第 5 步。
 * 契约只描述请求/响应/错误的行为合同；本地 adapter 实现同一契约。
 *
 * 安全边界（强制，见 docs/IMPLEMENTATION-BACKLOG.md §0）：
 * - 本地 adapter 只能验证领域状态、Repository 接口和功能契约；
 * - 不模拟、不宣称：安全邀请消费、并发原子性、RLS、跨用户隔离、
 *   成员暂停后的服务端访问封锁；
 * - 每个权限相关行为必须同时有允许与拒绝用例（contract tests 中落实）；
 * - 真实授权依赖数据库 RLS/GRANT/可信端（Phase D 交付）。
 *
 * 错误模型：所有方法以 RepositoryError 报告失败，不抛裸字符串；
 * code 枚举见 ErrorCode。
 */

import type { Profile, Membership, Invitation, MemberPermission } from './identity';
import type { Post, Comment, Favorite, Category, Tag } from './content';

/** 契约层统一错误码 */
export const ErrorCode = Object.freeze({
  NOT_FOUND: 'not_found',
  UNAUTHENTICATED: 'unauthenticated',
  FORBIDDEN: 'forbidden',
  VALIDATION: 'validation',
  CONFLICT: 'conflict',
  STORE_UNAVAILABLE: 'store_unavailable',
} as const);
export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

/** 契约层统一错误类型 */
export class RepositoryError extends Error {
  readonly code: ErrorCodeValue;
  constructor(code: ErrorCodeValue, message: string) {
    super(message);
    this.name = 'RepositoryError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* 输入 DTO（与领域类型分离；创建/更新只暴露允许字段） */
/* ------------------------------------------------------------------ */

/** 创建文章输入：status 只接受 draft/published，visibility 首期固定 members */
export interface CreatePostInput {
  title: string;
  contentMarkdown: string;
  excerpt?: string;
  categoryId?: string;
  status?: 'draft' | 'published';
}

/** 更新文章输入：部分更新；作者/ID/时间戳不可经此修改 */
export interface UpdatePostInput {
  title?: string;
  contentMarkdown?: string;
  excerpt?: string | null;
  categoryId?: string | null;
  status?: 'draft' | 'published' | 'archived';
}

/** 创建评论输入：parentId 最多一级（回复的回复拒绝） */
export interface CreateCommentInput {
  postId: string;
  content: string;
  parentId?: string;
}

/** 邀请创建输入：明文 token/联系方式 HMAC 只在服务端处理；本地 adapter 仅接受摘要 */
export interface CreateInvitationInput {
  tokenHash: string;
  expiresAt: string;
  boundContactType?: 'email';
  boundContactHash?: string;
  note?: string;
}

/* ------------------------------------------------------------------ */
/* 契约接口 */
/* ------------------------------------------------------------------ */

/**
 * 文章仓库契约。
 * 调用方身份由 callerId 显式传入（本地 adapter 无会话概念）；
 * 权限判断在本层只做功能级允许/拒绝，不代表服务端安全。
 */
export interface PostRepository {
  /** 按 id 取文章；不存在返回 null */
  getById(postId: string): Promise<Post | null>;
  /** 列出可见文章（本地 adapter：全部非软删除文章，按 createdAt 倒序） */
  list(): Promise<Post[]>;
  /** 列出某作者的文章（含草稿；供本人/管理视图使用） */
  listByAuthor(authorId: string): Promise<Post[]>;
  /** 创建文章；callerId 必须具有发布功能（本地 adapter 仅做非空校验） */
  create(callerId: string, input: CreatePostInput): Promise<Post>;
  /** 更新文章；仅作者本人允许（功能级判断，不构成安全授权） */
  update(callerId: string, postId: string, input: UpdatePostInput): Promise<Post>;
  /** 软删除文章（30 天恢复期语义）；仅作者本人允许 */
  softDelete(callerId: string, postId: string): Promise<Post>;
}

/**
 * 评论仓库契约。评论独立存储，不嵌套在文章里。
 */
export interface CommentRepository {
  /** 列出文章的评论（按 createdAt 正序）；本地 adapter 不过滤可见性 */
  listByPost(postId: string): Promise<Comment[]>;
  /** 创建评论或一级回复；parentId 指向的评论必须属于同一文章且不能是回复 */
  create(callerId: string, input: CreateCommentInput): Promise<Comment>;
  /** 软删除评论；仅评论作者本人允许（文章作者/管理员处置走 moderate_content，Phase D） */
  softDelete(callerId: string, commentId: string): Promise<Comment>;
}

/**
 * 收藏仓库契约：私人关系，仅本人读写。
 */
export interface FavoriteRepository {
  /** 本人收藏列表（按 createdAt 倒序） */
  listByUser(userId: string): Promise<Favorite[]>;
  /** 添加收藏；重复收藏返回原记录（幂等） */
  add(userId: string, postId: string): Promise<Favorite>;
  /** 取消收藏；返回是否确实删除 */
  remove(userId: string, postId: string): Promise<boolean>;
  /** 是否已收藏 */
  has(userId: string, postId: string): Promise<boolean>;
}

/**
 * 成员仓库契约：成员状态与权限的读取与本地演示变更。
 * 本地 adapter 不宣称暂停/移除已封锁服务端访问。
 */
export interface MemberRepository {
  getMembership(userId: string): Promise<Membership | null>;
  getProfile(userId: string): Promise<Profile | null>;
  /** 列出全部成员资料（本地演示；真实环境由 manage_members + RLS 约束） */
  listProfiles(): Promise<Profile[]>;
  /** 更新本人展示字段（display_name/avatar_url/bio）；更新他人拒绝 */
  updateOwnProfile(
    callerId: string,
    userId: string,
    patch: { displayName?: string; avatarUrl?: string | null; bio?: string | null }
  ): Promise<Profile>;
  /** 授予能力（本地演示）；重复授予同一活跃能力返回既有记录 */
  grantPermission(userId: string, permissionCode: MemberPermission['permissionCode'], grantedBy: string): Promise<MemberPermission>;
  /** 撤销能力 */
  revokePermission(userId: string, permissionCode: MemberPermission['permissionCode'], revokedBy: string): Promise<void>;
  /** 查询某用户当前活跃能力集合 */
  listActivePermissions(userId: string): Promise<MemberPermission[]>;
}

/**
 * 邀请仓库契约：状态机 pending/claimed/revoked/expired。
 * 本地仅验证状态转换与错误类型；不模拟并发消费安全。
 */
export interface InvitationRepository {
  getById(invitationId: string): Promise<Invitation | null>;
  list(): Promise<Invitation[]>;
  create(callerId: string, input: CreateInvitationInput): Promise<Invitation>;
  /** 领取邀请：pending 且未过期 → claimed；终态/过期/Hash 不匹配拒绝 */
  claim(
    callerId: string,
    input: { invitationId: string; tokenHash: string }
  ): Promise<{ invitation: Invitation; membership: Membership; permissions: MemberPermission[] }>;
  /** 撤销邀请：pending → revoked；终态清除联系方式 HMAC */
  revoke(callerId: string, invitationId: string): Promise<Invitation>;
}

/**
 * 分类与标签只读契约（TAX-01：普通成员只读，不开放客户端写入）。
 */
export interface TaxonomyRepository {
  listCategories(): Promise<Category[]>;
  listTags(): Promise<Tag[]>;
}

/** 全量仓库集合 */
export interface RepositoryBundle {
  posts: PostRepository;
  comments: CommentRepository;
  favorites: FavoriteRepository;
  members: MemberRepository;
  invitations: InvitationRepository;
  taxonomy: TaxonomyRepository;
}
