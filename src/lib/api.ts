/**
 * 前端 API 客户端（与后端 server/routes/* 契约严格对应）
 *
 * 设计原则：
 * 1. 单一入口，类型化请求/响应，字段与后端 snake→camel 转换集中在此
 * 2. 会话用 httpOnly cookie，前端不接触 token
 * 3. 错误统一为 ApiError（含 code 与中文 message），调用方只需判断 code
 * 4. 不依赖任何第三方 SDK（无 Supabase）
 */

/* ------------------------------------------------------------------ */
/* 类型（与后端返回字段对齐）                                            */
/* ------------------------------------------------------------------ */

export interface ApiProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
}

export interface ApiPermissions {
  publishPosts: boolean;
  manageMembers: boolean;
  moderateContent: boolean;
}

export interface ApiMe {
  accountId: string;
  profile: ApiProfile | null;
  membershipStatus: 'active' | 'suspended' | 'removed' | null;
  permissions: ApiPermissions;
}

export interface ApiPostSummary {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  cover_image_path: string | null;
  status: 'draft' | 'published' | 'archived';
  visibility: 'members' | 'public';
  published_at: string | null;
  created_at: string;
  updated_at: string;
  category_id: string | null;
  category_name: string | null;
  author_id: string;
  author_username: string;
  author_display_name: string | null;
}

export interface ApiPostDetail extends ApiPostSummary {
  content_markdown: string;
  cover_image_path: string | null;
  tag_names: string[];
  tag_ids: string[];
  /** 治理字段：作者与管理员可见（后端对非作者返回 404，故通常为 null） */
  hidden_at: string | null;
  hidden_reason: string | null;
}

export interface ApiComment {
  id: string;
  post_id: string;
  parent_id: string | null;
  content: string;
  created_at: string;
  edited_at: string | null;
  author_id: string;
  author_username: string;
  author_display_name: string | null;
}

export interface ApiMember {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  created_at: string;
  status: 'active' | 'suspended' | 'removed' | null;
  join_method: string | null;
  joined_at: string | null;
  permissions: string[];
}

export interface ApiInvitation {
  id: string;
  created_at: string;
  expires_at: string;
  claimed_at: string | null;
  revoked_at: string | null;
  expired_at: string | null;
  note: string | null;
  created_by_username: string;
  claimed_by_username: string | null;
  status: 'pending' | 'claimed' | 'revoked' | 'expired';
}

export interface ApiTaxonomy {
  categories: Array<{ id: string; name: string; slug: string }>;
  tags: Array<{ id: string; name: string; slug: string }>;
}

/* ------------------------------------------------------------------ */
/* 错误类型                                                             */
/* ------------------------------------------------------------------ */

export type ApiErrorCode =
  | 'unauthenticated'
  | 'no_profile'
  | 'not_active_member'
  | 'forbidden'
  | 'not_found'
  | 'validation'
  | 'weak_password'
  | 'invalid_credentials'
  | 'invalid_invitation'
  | 'invitation_used'
  | 'invitation_expired'
  | 'invitation_revoked'
  | 'email_taken'
  | 'username_taken'
  | 'conflict'
  | 'self_change'
  | 'unsupported_type'
  | 'too_large'
  | 'invalid_argument'
  | 'internal'
  | 'network';

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

/** 错误码 → 用户可读中文（调用方也可直接用 error.message） */
export const apiErrorText: Record<string, string> = {
  unauthenticated: '请先登录',
  no_profile: '账号尚未完成社区注册',
  not_active_member: '当前成员状态不允许此操作',
  forbidden: '没有权限执行此操作',
  not_found: '内容不存在或已被删除',
  validation: '输入内容不合法',
  weak_password: '密码至少 8 位且包含字母和数字',
  invalid_credentials: '邮箱或密码不正确',
  invalid_invitation: '邀请码无效',
  invitation_used: '该邀请码已被使用',
  invitation_expired: '邀请码已过期',
  invitation_revoked: '邀请码已被撤销',
  email_taken: '该邮箱已注册',
  username_taken: '该用户名已被占用',
  conflict: '操作冲突，请刷新后重试',
  self_change: '不能修改自己的成员状态',
  unsupported_type: '仅支持 JPEG / PNG / WebP / GIF',
  too_large: '文件超过大小限制',
  invalid_argument: '请求参数格式不正确',
  internal: '服务器内部错误，请稍后重试',
  network: '网络连接失败，请检查网络',
};

/* ------------------------------------------------------------------ */
/* 请求核心                                                             */
/* ------------------------------------------------------------------ */

const BASE = '/api';

async function request<T>(
  path: string,
  options: RequestInit & { json?: unknown } = {}
): Promise<T> {
  const { json, headers, ...rest } = options;

  const init: RequestInit = {
    ...rest,
    headers: {
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    // cookie 会话必须携带同源凭证
    credentials: 'same-origin',
  };

  if (json !== undefined) init.body = JSON.stringify(json);

  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new ApiError(0, 'network', apiErrorText.network);
  }

  // 204 无内容
  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    if (!response.ok) {
      throw new ApiError(response.status, 'internal', apiErrorText.internal);
    }
    return (await response.text()) as unknown as T;
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const code = (payload?.error ?? 'internal') as ApiErrorCode;
    const message = payload?.message ?? apiErrorText[code] ?? apiErrorText.internal;
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}

const get = <T>(path: string) => request<T>(path);
const post = <T>(path: string, json?: unknown) => request<T>(path, { method: 'POST', json });
const patch = <T>(path: string, json?: unknown) => request<T>(path, { method: 'PATCH', json });
const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });

/* ------------------------------------------------------------------ */
/* 认证                                                                 */
/* ------------------------------------------------------------------ */

export const authApi = {
  register(input: { code: string; email: string; password: string; username: string }) {
    return post<{ profileId: string; username: string; permissions: ApiPermissions }>(
      '/auth/register',
      input
    );
  },

  login(input: { email: string; password: string }) {
    return post<{ ok: true }>('/auth/login', input);
  },

  logout() {
    return post<{ ok: true }>('/auth/logout');
  },

  me() {
    return get<ApiMe>('/auth/me');
  },

  updateProfile(input: {
    displayName?: string;
    avatarUrl?: string | null;
    bio?: string | null;
  }) {
    return patch<{ ok: true }>('/auth/me/profile', input);
  },

  changePassword(input: { currentPassword: string; newPassword: string }) {
    return post<{ ok: true; reauth: boolean }>('/auth/me/password', input);
  },
};

/* ------------------------------------------------------------------ */
/* 文章                                                                 */
/* ------------------------------------------------------------------ */

export interface CreatePostInput {
  title: string;
  contentMarkdown: string;
  excerpt?: string;
  categoryId?: string | null;
  tagIds?: string[];
  coverImagePath?: string | null;
}

export interface UpdatePostInput {
  title?: string;
  contentMarkdown?: string;
  excerpt?: string | null;
  categoryId?: string | null;
  tagIds?: string[];
  coverImagePath?: string | null;
}

export const postsApi = {
  list(params: { limit?: number; search?: string; cursor?: string; categoryId?: string; tagId?: string } = {}) {
    const qs = new URLSearchParams();
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.search) qs.set('search', params.search);
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.categoryId) qs.set('categoryId', params.categoryId);
    if (params.tagId) qs.set('tagId', params.tagId);
    const suffix = qs.toString() ? `?${qs}` : '';
    return get<{ items: ApiPostSummary[]; nextCursor: string | null; hasMore: boolean }>(
      `/posts${suffix}`
    );
  },

  detail(idOrSlug: string) {
    return get<{ post: ApiPostDetail }>(`/posts/${encodeURIComponent(idOrSlug)}`);
  },

  create(input: CreatePostInput) {
    return post<{ id: string; slug: string }>('/posts', input);
  },

  update(id: string, input: UpdatePostInput) {
    return patch<{ ok: true }>(`/posts/${id}`, input);
  },

  publish(id: string) {
    return post<{ ok: true; publishedAt: string }>(`/posts/${id}/publish`);
  },

  archive(id: string) {
    return post<{ ok: true }>(`/posts/${id}/archive`);
  },

  softDelete(id: string) {
    return del<{ ok: true }>(`/posts/${id}`);
  },

  restore(id: string) {
    return post<{ ok: true }>(`/posts/${id}/restore`);
  },
};

/* ------------------------------------------------------------------ */
/* 评论                                                                 */
/* ------------------------------------------------------------------ */

export const commentsApi = {
  listByPost(postId: string) {
    return get<{ items: ApiComment[] }>(`/posts/${postId}/comments`);
  },

  create(postId: string, input: { content: string; parentId?: string | null }) {
    return post<{ id: string; createdAt: string }>(`/posts/${postId}/comments`, input);
  },

  /** 编辑评论（仅作者，发表后 15 分钟内） */
  update(commentId: string, content: string) {
    return patch<{ ok: true; editedAt: string | null }>(`/comments/${commentId}`, { content });
  },

  remove(commentId: string) {
    return del<{ ok: true }>(`/comments/${commentId}`);
  },
};

/* ------------------------------------------------------------------ */
/* 邀请                                                                 */
/* ------------------------------------------------------------------ */

export const invitationsApi = {
  /** 生成邀请码：明文 code 只在返回值中出现一次 */
  create(input: { expiresInDays?: number; note?: string } = {}) {
    return post<{ id: string; code: string; expiresAt: string }>('/invitations', input);
  },

  list() {
    return get<{ items: ApiInvitation[] }>('/invitations');
  },

  revoke(id: string) {
    return post<{ ok: true }>(`/invitations/${id}/revoke`);
  },

  /** 注册页预检查：不消费邀请 */
  verify(code: string) {
    return post<{ valid: boolean; reason?: string }>('/invitations/verify', { code });
  },
};

/* ------------------------------------------------------------------ */
/* 成员与权限                                                           */
/* ------------------------------------------------------------------ */

export const membersApi = {
  /** 单个成员公开资料（active 成员可读） */
  get(userId: string) {
    return get<{ member: ApiMember }>(`/members/${userId}`);
  },

  list() {
    return get<{ items: ApiMember[] }>('/members');
  },

  setStatus(userId: string, status: 'active' | 'suspended' | 'removed', reason?: string) {
    return patch<{ ok: true }>(`/members/${userId}/status`, { status, reason });
  },

  grant(userId: string, code: 'publish_posts' | 'manage_members' | 'moderate_content', reason?: string) {
    return post<{ ok: true }>(`/members/${userId}/permissions`, { code, reason });
  },

  revoke(userId: string, code: 'publish_posts' | 'manage_members' | 'moderate_content') {
    return del<{ ok: true }>(`/members/${userId}/permissions/${code}`);
  },

  taxonomy() {
    return get<ApiTaxonomy>('/members/taxonomy');
  },
};

/* ------------------------------------------------------------------ */
/* 收藏（M1-04）                                                         */
/* ------------------------------------------------------------------ */

export interface ApiFavoriteItem {
  post_id: string;
  created_at: string;
  title: string;
  slug: string;
  excerpt: string | null;
  status: string;
  cover_image_path: string | null;
  published_at: string | null;
  post_created_at: string;
  author_id: string;
  author_username: string;
  author_display_name: string | null;
}

export const favoritesApi = {
  list() {
    return get<{ items: ApiFavoriteItem[] }>('/favorites');
  },

  toggle(postId: string) {
    return post<{ favorited: boolean }>(`/favorites/${postId}/toggle`);
  },

  status(postId: string) {
    return get<{ favorited: boolean }>(`/favorites/${postId}/status`);
  },
};

/* ------------------------------------------------------------------ */
/* 我的文章（M1-05）                                                     */
/* ------------------------------------------------------------------ */

export type MyPostBucket = 'draft' | 'published' | 'archived' | 'deleted';

export interface ApiMyPost {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  status: 'draft' | 'published' | 'archived';
  visibility: 'members' | 'public';
  cover_image_path: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  category_id: string | null;
  category_name: string | null;
}

export interface ApiMyPostCounts {
  draft: number;
  published: number;
  archived: number;
  deleted: number;
}

export const myPostsApi = {
  list(bucket: MyPostBucket = 'published', limit = 50) {
    const qs = new URLSearchParams({ bucket, limit: String(limit) });
    return get<{ items: ApiMyPost[]; counts: ApiMyPostCounts }>(`/my-posts/mine?${qs}`);
  },

  /** 导出单篇（浏览器直接下载 Markdown） */
  exportOne(postId: string): void {
    window.open(`${BASE}/my-posts/export/${postId}`, '_blank');
  },

  /** 导出全部（浏览器直接下载 zip） */
  exportAll(): void {
    window.open(`${BASE}/my-posts/export`, '_blank');
  },
};

/* ------------------------------------------------------------------ */
/* 分类与标签管理（M1-03，仅管理员可写）                                  */
/* ------------------------------------------------------------------ */

export const taxonomyAdminApi = {
  createCategory(input: { name: string; slug: string; description?: string }) {
    return post<{ id: string }>('/taxonomy/categories', input);
  },
  renameCategory(id: string, name: string) {
    return patch<{ ok: true }>(`/taxonomy/categories/${id}`, { name });
  },
  deleteCategory(id: string) {
    return del<{ ok: true }>(`/taxonomy/categories/${id}`);
  },
  createTag(input: { name: string; slug: string }) {
    return post<{ id: string }>('/taxonomy/tags', input);
  },
  renameTag(id: string, name: string) {
    return patch<{ ok: true }>(`/taxonomy/tags/${id}`, { name });
  },
  deleteTag(id: string) {
    return del<{ ok: true }>(`/taxonomy/tags/${id}`);
  },
};

/* ------------------------------------------------------------------ */
/* 举报（C-11）                                                          */
/* ------------------------------------------------------------------ */

export type ReportReason = 'spam' | 'abuse' | 'illegal' | 'privacy' | 'off_topic' | 'other';

/** 管理端举报列表：按目标合并 */
export interface AdminReportGroup {
  targetType: 'post' | 'comment';
  targetId: string;
  target: {
    title?: string;
    content?: string;
    status?: string;
    hiddenAt: string | null;
  } | null;
  reportCount: number;
  reasons: string[];
  details: string[];
  reporters: string[];
  latestAt: string;
  reportIds: string[];
}

/** 管理端已隐藏内容列表 */
export interface HiddenItem {
  targetType: 'post' | 'comment';
  targetId: string;
  title?: string;
  content?: string;
  hiddenAt: string;
  hiddenReason: string;
  authorUsername: string;
}

export const reportsApi = {
  create(input: { targetType: 'post' | 'comment'; targetId: string; reason: ReportReason; detail?: string }) {
    return post<{ ok: true; message: string }>('/reports', input);
  },
  adminList() {
    return get<{ items: AdminReportGroup[] }>('/reports/admin');
  },
  dismiss(id: string, note: string) {
    return post<{ ok: true }>(`/reports/${id}/dismiss`, { note });
  },
  hidden(limit = 100) {
    return get<{ items: HiddenItem[] }>(`/reports/hidden?limit=${limit}`);
  },
  hide(input: { targetType: 'post' | 'comment'; targetId: string; reason: string }) {
    return post<{ ok: true; message: string }>('/reports/hide', input);
  },
  restore(input: { targetType: 'post' | 'comment'; targetId: string; note?: string }) {
    return post<{ ok: true; message: string }>('/reports/restore', input);
  },
  history(targetType: 'post' | 'comment', targetId: string) {
    type HistoryItem = { action: string; reason: string; created_at: string };
    return get<{ items: HistoryItem[] }>(`/reports/history/${targetType}/${targetId}`);
  },
};

/* ------------------------------------------------------------------ */
/* 申诉（S-03）                                                          */
/* ------------------------------------------------------------------ */

export interface ApiAppeal {
  id: string;
  post_id: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  resolution_note: string | null;
  created_at: string;
  post_title: string | null;
  appellant_username: string | null;
}

export const appealsApi = {
  forPost(postId: string) {
    return get<{ appeal: ApiAppeal | null }>(`/appeals/post/${postId}`);
  },
  create(postId: string, reason: string) {
    return post<{ id: string; createdAt: string }>(`/appeals/post/${postId}`, { reason });
  },
  adminList() {
    return get<{ items: ApiAppeal[] }>('/appeals/admin');
  },
  resolve(id: string, input: { approved: boolean; note?: string }) {
    return post<{ ok: true; message: string }>(`/appeals/${id}/resolve`, input);
  },
};

/* ------------------------------------------------------------------ */
/* 账号注销（R-07）                                                      */
/* ------------------------------------------------------------------ */

export interface DeletionState {
  requestedAt: string;
  scheduledAt: string;
  mode: 'delete_content' | 'keep_anonymized';
}

export const accountDeletionApi = {
  status() {
    return get<{ deletion: DeletionState | null }>('/me/deletion');
  },
  request(input: { password: string; username: string; mode: 'delete_content' | 'keep_anonymized' }) {
    return post<{ requestedAt: string; scheduledAt: string }>('/me/deletion', input);
  },
  cancel(input: { password: string }) {
    return post<{ ok: true }>('/me/deletion/cancel', input);
  },
};

/* ------------------------------------------------------------------ */
/* 忘记密码（R-05）                                                      */
/* ------------------------------------------------------------------ */

export const passwordResetsApi = {
  /** 管理员按成员 ID 生成重置码（明文只返回一次） */
  createCode(userId: string) {
    return post<{ ok: true; code: string; expiresInHours: number }>('/password-resets/reset-code', { userId });
  },
  /** 用户凭重置码重置（无需登录） */
  reset(input: { email: string; code: string; newPassword: string }) {
    return post<{ ok: true; message: string }>('/password-resets/reset', input);
  },
};

/* ------------------------------------------------------------------ */
/* 通知（C-13）                                                          */
/* ------------------------------------------------------------------ */

export interface ApiNotification {
  id: string;
  type: 'reply' | 'moderation';
  payload: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
  actor_username: string | null;
  actor_display_name: string | null;
  post_uuid: string | null;
  post_title: string | null;
}

export const notificationsApi = {
  unreadCount() {
    return get<{ count: number }>('/notifications/unread-count');
  },
  list() {
    return get<{ items: ApiNotification[]; unread: number }>('/notifications');
  },
  markRead(id: string) {
    return post<{ ok: true }>(`/notifications/${id}/read`);
  },
  markAllRead() {
    return post<{ ok: true; marked: number }>('/notifications/read-all');
  },
};

/* ------------------------------------------------------------------ */
/* 上传                                                                 */
/* ------------------------------------------------------------------ */

export const uploadsApi = {
  async image(file: File): Promise<{ path: string; bytes: number; mimeType: string }> {
    const form = new FormData();
    form.append('file', file);

    let response: Response;
    try {
      response = await fetch(`${BASE}/uploads`, {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
      });
    } catch {
      throw new ApiError(0, 'network', apiErrorText.network);
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const code = (payload?.error ?? 'internal') as ApiErrorCode;
      throw new ApiError(response.status, code, payload?.message ?? apiErrorText[code]);
    }
    return payload;
  },
};

/* ------------------------------------------------------------------ */
/* 健康检查                                                             */
/* ------------------------------------------------------------------ */

export const healthApi = {
  check() {
    return get<{ ok: boolean; db: 'up' | 'down'; time: string }>('/health');
  },
};

/** 汇总导出，便于调用方 `import { api } from '@/lib/api'` */
export const api = {
  auth: authApi,
  posts: postsApi,
  comments: commentsApi,
  invitations: invitationsApi,
  members: membersApi,
  uploads: uploadsApi,
  health: healthApi,
  favorites: favoritesApi,
  myPosts: myPostsApi,
  taxonomyAdmin: taxonomyAdminApi,
  reports: reportsApi,
  appeals: appealsApi,
  accountDeletion: accountDeletionApi,
  passwordResets: passwordResetsApi,
  notifications: notificationsApi,
};

export default api;