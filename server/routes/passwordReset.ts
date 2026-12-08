/**
 * 忘记密码（S-04）
 *
 * 无邮件服务方案：
 * 1. 成员联系管理员
 * 2. 管理员在后台对其账号生成一次性重置码（明文只显示一次，24 小时有效）
 * 3. 成员在登录页用「邮箱 + 重置码 + 新密码」自助设置新密码
 */
import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { hashPassword, validatePasswordStrength } from '../auth/password.ts';
import { HttpError, requirePermission } from '../middleware/auth.ts';
import { destroyAllSessions } from '../auth/session.ts';

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

export default async function passwordResetRoutes(app: FastifyInstance): Promise<void> {
  /** 管理员生成重置码（按成员 ID 或邮箱；明文只返回一次） */
  app.post('/reset-code', { preHandler: requirePermission('manage_members') }, async (request) => {
    const schema = z.object({
      userId: z.string().uuid().optional(),
      email: z.string().trim().email().max(254).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success || (!parsed.data.userId && !parsed.data.email)) {
      throw new HttpError(400, 'validation', '须提供成员 ID 或邮箱');
    }

    let account: { id: string; is_disabled: boolean } | null = null;
    if (parsed.data.userId) {
      // 按成员 ID：profiles → accounts
      account = await queryOne<{ id: string; is_disabled: boolean }>(
        `SELECT a.id, a.is_disabled
           FROM profiles p
           JOIN accounts a ON a.id = p.account_id
          WHERE p.id = $1`,
        [parsed.data.userId]
      );
      if (!account) throw new HttpError(404, 'not_found', '成员不存在');
    } else {
      const email = parsed.data.email!.toLowerCase();
      account = await queryOne<{ id: string; is_disabled: boolean }>(
        `SELECT id, is_disabled FROM accounts WHERE lower(email) = $1`,
        [email]
      );
      if (!account) throw new HttpError(404, 'not_found', '该邮箱未注册');
    }
    if (account.is_disabled) throw new HttpError(409, 'conflict', '账号已被禁用');

    const creatorId = request.actor!.profileId!;
    const code = randomBytes(24).toString('hex');

    await query(
      `INSERT INTO password_resets (account_id, token_hash, created_by, expires_at)
       VALUES ($1, $2, $3, now() + interval '24 hours')`,
      [account.id, sha256Hex(code), creatorId]
    );

    return { ok: true, code, expiresInHours: 24 };
  });

  /** 用户凭重置码设置新密码 */
  app.post('/reset', async (request) => {
    const schema = z.object({
      code: z.string().trim().min(8).max(200),
      email: z.string().trim().email().max(254),
      newPassword: z.string().min(8).max(200),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    const { code, email, newPassword } = parsed.data;

    const strengthError = validatePasswordStrength(newPassword);
    if (strengthError) throw new HttpError(400, 'weak_password', strengthError);

    const reset = await queryOne<{
      id: string;
      account_id: string;
      used_at: Date | null;
      expires_at: Date;
      email: string;
    }>(
      `SELECT r.id, r.account_id, r.used_at, r.expires_at, a.email
         FROM password_resets r
         JOIN accounts a ON a.id = r.account_id
        WHERE r.token_hash = $1`,
      [sha256Hex(code.trim())]
    );

    if (!reset) throw new HttpError(400, 'invalid_code', '重置码无效');
    if (reset.used_at) throw new HttpError(400, 'code_used', '重置码已被使用');
    if (new Date(reset.expires_at) <= new Date()) throw new HttpError(400, 'code_expired', '重置码已过期');
    if (reset.email.toLowerCase() !== email.toLowerCase()) {
      throw new HttpError(400, 'email_mismatch', '邮箱与重置码不匹配');
    }

    const passwordHash = await hashPassword(newPassword);

    await withTransaction(async (client) => {
      // 原子标记已使用（防并发重用）
      const marked = await client.query(
        `UPDATE password_resets SET used_at = now()
          WHERE id = $1 AND used_at IS NULL`,
        [reset.id]
      );
      if (marked.rowCount === 0) throw new HttpError(400, 'code_used', '重置码已被使用');

      await client.query(`UPDATE accounts SET password_hash = $2 WHERE id = $1`, [
        reset.account_id,
        passwordHash,
      ]);
    });

    // 撤销全部会话
    await destroyAllSessions(reset.account_id);

    return { ok: true, message: '密码已重置，请使用新密码登录' };
  });
}