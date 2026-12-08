/**
 * 认证路由：注册（邀请码）/ 登录 / 登出 / 当前身份
 *
 * 注册是关键事务：必须原子完成「消费邀请 + 建账号 + 建资料 + 建成员 + 授权 + 审计」，
 * 任一步失败全部回滚，不允许留下半成品成员身份。
 */
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { hashPassword, verifyPassword, validatePasswordStrength } from '../auth/password.ts';
import {
  createSession,
  destroySession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from '../auth/session.ts';
import { HttpError, loadPermissions, requireAuth } from '../middleware/auth.ts';
import { internalImagePathSchema } from '../validation/imagePath.ts';

const registerSchema = z.object({
  code: z.string().trim().min(8).max(200),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(200),
  username: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[\p{L}\p{N}_-]+$/u, '用户名只能包含字母、数字、下划线、连字符'),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  /** 注册：凭邀请码创建账号并成为 active 成员，自动获得 publish_posts */
  app.post('/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    }
    const { code, email, password, username } = parsed.data;

    const strengthError = validatePasswordStrength(password);
    if (strengthError) throw new HttpError(400, 'weak_password', strengthError);

    // 密码哈希在事务外完成，避免长时间持锁
    const passwordHash = await hashPassword(password);
    const codeHash = sha256Hex(code);
    const normalizedEmail = email.toLowerCase();

    const result = await withTransaction(async (client) => {
      // 1) 锁定邀请行：并发请求只有一个能走到消费分支
      const inv = await client.query<{
        id: string;
        created_by: string;
        expires_at: Date;
        claimed_at: Date | null;
        revoked_at: Date | null;
        expired_at: Date | null;
      }>(
        `SELECT id, created_by, expires_at, claimed_at, revoked_at, expired_at
           FROM invitations WHERE code_hash = $1 FOR UPDATE`,
        [codeHash]
      );

      const invitation = inv.rows[0];
      if (!invitation) throw new HttpError(400, 'invalid_invitation', '邀请码无效');
      if (invitation.revoked_at) throw new HttpError(400, 'invitation_revoked', '邀请码已被撤销');
      if (invitation.expired_at) throw new HttpError(400, 'invitation_expired', '邀请码已过期');
      if (invitation.claimed_at) throw new HttpError(400, 'invitation_used', '邀请码已被使用');
      if (new Date(invitation.expires_at) <= new Date()) {
        throw new HttpError(400, 'invitation_expired', '邀请码已过期');
      }

      // 2) 账号
      const emailTaken = await client.query(`SELECT 1 FROM accounts WHERE lower(email) = $1`, [
        normalizedEmail,
      ]);
      if (emailTaken.rowCount) throw new HttpError(409, 'email_taken', '该邮箱已注册');

      const account = await client.query<{ id: string }>(
        `INSERT INTO accounts (email, password_hash) VALUES ($1, $2) RETURNING id`,
        [normalizedEmail, passwordHash]
      );
      const accountId = account.rows[0].id;

      // 3) 业务资料
      const usernameTaken = await client.query(`SELECT 1 FROM profiles WHERE lower(username) = $1`, [
        username.toLowerCase(),
      ]);
      if (usernameTaken.rowCount) throw new HttpError(409, 'username_taken', '该用户名已被占用');

      const profile = await client.query<{ id: string }>(
        `INSERT INTO profiles (account_id, username, display_name)
         VALUES ($1, $2, $2) RETURNING id`,
        [accountId, username]
      );
      const profileId = profile.rows[0].id;

      // 4) 消费邀请
      await client.query(
        `UPDATE invitations SET claimed_by = $1, claimed_at = now() WHERE id = $2`,
        [profileId, invitation.id]
      );
      await client.query(
        `INSERT INTO invitation_events (invitation_id, actor_profile_id, action)
         VALUES ($1, $2, 'claimed')`,
        [invitation.id, profileId]
      );

      // 5) 成员资格
      await client.query(
        `INSERT INTO memberships (user_id, status, join_method, invitation_id)
         VALUES ($1, 'active', 'invitation', $2)`,
        [profileId, invitation.id]
      );
      await client.query(
        `INSERT INTO membership_events (user_id, actor_profile_id, from_status, to_status, reason)
         VALUES ($1, $1, NULL, 'active', '邀请注册')`,
        [profileId]
      );

      // 6) 默认发布权限（邀请加入即授予）
      await client.query(
        `INSERT INTO member_permissions (user_id, permission_code, grant_source, granted_by)
         VALUES ($1, 'publish_posts', 'invite_default', $2)`,
        [profileId, invitation.created_by]
      );
      await client.query(
        `INSERT INTO member_permission_events
           (user_id, actor_profile_id, permission_code, action, grant_source, reason)
         VALUES ($1, $1, 'publish_posts', 'granted', 'invite_default', '邀请注册默认授予')`,
        [profileId]
      );

      return { accountId, profileId, username };
    });

    // 7) 建立会话
    const { token, expiresAt } = await createSession(
      result.accountId,
      request.headers['user-agent'] ?? null,
      request.ip
    );
    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));

    return reply.status(201).send({
      profileId: result.profileId,
      username: result.username,
      permissions: { publishPosts: true, manageMembers: false, moderateContent: false },
    });
  });

  /** 登录 */
  app.post('/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '邮箱或密码格式不正确');
    const { email, password } = parsed.data;

    const account = await queryOne<{
      id: string;
      password_hash: string;
      is_disabled: boolean;
    }>(
      `SELECT id, password_hash, is_disabled FROM accounts WHERE lower(email) = $1`,
      [email.toLowerCase()]
    );

    // 统一失败文案，避免账号枚举
    const invalid = new HttpError(401, 'invalid_credentials', '邮箱或密码不正确');
    if (!account || account.is_disabled) throw invalid;

    const ok = await verifyPassword(password, account.password_hash);
    if (!ok) throw invalid;

    const { token, expiresAt } = await createSession(
      account.id,
      request.headers['user-agent'] ?? null,
      request.ip
    );
    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));

    return { ok: true };
  });

  /** 登出 */
  app.post('/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await destroySession(token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  /** 当前身份（前端 AuthContext 用） */
  app.get('/me', { preHandler: requireAuth }, async (request) => {
    const actor = request.actor!;
    const permissions = actor.profileId
      ? await loadPermissions(actor.profileId)
      : { publishPosts: false, manageMembers: false, moderateContent: false };

    const profile = actor.profileId
      ? await queryOne<{
          id: string;
          username: string;
          display_name: string | null;
          avatar_url: string | null;
          bio: string | null;
        }>(
          `SELECT id, username, display_name, avatar_url, bio FROM profiles WHERE id = $1`,
          [actor.profileId]
        )
      : null;

    return {
      accountId: actor.accountId,
      profile,
      membershipStatus: actor.membershipStatus,
      permissions,
    };
  });

  /** 更新自己的资料（仅 display_name / avatar_url / bio） */
  app.patch(
    '/me/profile',
    { preHandler: requireAuth },
    async (request) => {
      const actor = request.actor!;
      if (!actor.profileId) throw new HttpError(403, 'no_profile', '账号尚未完成社区注册');

      const schema = z.object({
        displayName: z.string().trim().min(1).max(40).optional(),
        avatarUrl: internalImagePathSchema,
        bio: z.string().trim().max(500).nullable().optional(),
      });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) throw new HttpError(400, 'validation', '资料格式不正确');
      const { displayName, avatarUrl, bio } = parsed.data;

      await query(
        `UPDATE profiles
            SET display_name = COALESCE($2, display_name),
                avatar_url   = CASE WHEN $3::boolean THEN $4 ELSE avatar_url END,
                bio          = CASE WHEN $5::boolean THEN $6 ELSE bio END
          WHERE id = $1`,
        [
          actor.profileId,
          displayName ?? null,
          avatarUrl !== undefined,
          avatarUrl ?? null,
          bio !== undefined,
          bio ?? null,
        ]
      );

      return { ok: true };
    }
  );

  /** 修改密码（需当前密码验证；改后撤销全部其他会话） */
  app.post('/me/password', { preHandler: requireAuth }, async (request) => {
    const actor = request.actor!;
    const schema = z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(8).max(200),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { currentPassword, newPassword } = parsed.data;

    const strengthError = validatePasswordStrength(newPassword);
    if (strengthError) throw new HttpError(400, 'weak_password', strengthError);

    const account = await queryOne<{ password_hash: string }>(
      `SELECT password_hash FROM accounts WHERE id = $1`,
      [actor.accountId]
    );
    if (!account) throw new HttpError(404, 'not_found', '账号不存在');

    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) throw new HttpError(403, 'forbidden', '当前密码不正确');

    const nextHash = await hashPassword(newPassword);
    await query(`UPDATE accounts SET password_hash = $2 WHERE id = $1`, [actor.accountId, nextHash]);

    // 撤销全部会话，强制重新登录
    await query(`DELETE FROM sessions WHERE account_id = $1`, [actor.accountId]);
    return { ok: true, reauth: true };
  });
}
