/**
 * 授权中间件（替代 Supabase RLS 的应用层边界）
 *
 * ⚠️ 这是本架构最关键的安全边界：
 * RLS 是「数据库默认拒绝」，应用层必须**每个路由显式声明**。
 * 规则（写进 PR 审查清单）：
 *   1. 所有写操作必须挂 requireAuth + requireMember（或 requirePermission）
 *   2. 公开只读接口必须显式标注 publicRoute 并说明原因
 *   3. 任何路由不得跳过身份校验直接写库
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { query } from '../db.ts';
import { resolveSession, SESSION_COOKIE, type SessionActor } from '../auth/session.ts';

export interface PermissionSet {
  publishPosts: boolean;
  manageMembers: boolean;
  moderateContent: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor?: SessionActor;
    permissions?: PermissionSet;
  }
}

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** 读取会话并挂到 request；无会话则抛 401 */
export const requireAuth = async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
  const token = request.cookies[SESSION_COOKIE];
  const actor = token ? await resolveSession(token) : null;
  if (!actor) {
    throw new HttpError(401, 'unauthenticated', '请先登录');
  }
  request.actor = actor;
};

/** 要求业务主体（profile）已建立 */
export const requireProfile = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  await requireAuth(request, reply);
  if (!request.actor?.profileId) {
    throw new HttpError(403, 'no_profile', '账号尚未完成社区注册');
  }
};

/** 要求成员状态为 active */
export const requireMember = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  await requireProfile(request, reply);
  if (request.actor?.membershipStatus !== 'active') {
    throw new HttpError(403, 'not_active_member', '当前成员状态不允许此操作');
  }
};

/** 加载当前用户权限集（未登录返回全 false） */
export const loadPermissions = async (profileId: string): Promise<PermissionSet> => {
  const result = await query<{ permission_code: string }>(
    `SELECT permission_code FROM member_permissions
      WHERE user_id = $1 AND is_active AND revoked_at IS NULL`,
    [profileId]
  );
  const codes = new Set(result.rows.map((r) => r.permission_code));
  return {
    publishPosts: codes.has('publish_posts'),
    manageMembers: codes.has('manage_members'),
    moderateContent: codes.has('moderate_content'),
  };
};

/** 要求指定能力（先满足 active membership） */
export const requirePermission = (code: 'publish_posts' | 'manage_members' | 'moderate_content') => {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await requireMember(request, reply);
    const profileId = request.actor!.profileId!;
    const result = await query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM member_permissions
          WHERE user_id = $1 AND permission_code = $2 AND is_active AND revoked_at IS NULL
       ) AS ok`,
      [profileId, code]
    );
    if (!result.rows[0]?.ok) {
      throw new HttpError(403, 'forbidden', `缺少权限：${code}`);
    }
    request.permissions = await loadPermissions(profileId);
  };
};

/** 可选认证：有会话就挂 actor，没有也放行（用于公开页面按身份差异化） */
export const optionalAuth = async (request: FastifyRequest): Promise<void> => {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return;
  const actor = await resolveSession(token);
  if (actor) request.actor = actor;
};
