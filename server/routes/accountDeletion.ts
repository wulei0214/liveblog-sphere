/**
 * 账号注销（R-07）：申请、撤销、到期执行
 *
 * 流程（docs/剩余功能设计文档-V0.7.md §六）：
 *   正常 ──申请──▶ 待注销（7 天）──到期定时执行──▶ 已注销
 *              └──撤销──▶ 正常
 *
 * 两种模式：delete_content（删文章+评论抹除）/ keep_anonymized（保留并匿名）
 *
 * 关键决策（设计文档 §6.3）：
 * - 不删 profiles 行（多张表 ON DELETE RESTRICT 指向它），改为匿名化
 * - username 改为 deleted-<随机串> 并释放原用户名；昵称写死「已注销用户」
 * - 执行在单事务内，失败整体回滚由下轮重试
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

import { query, queryOne, withTransaction } from '../db.ts';
import { verifyPassword } from '../auth/password.ts';
import { env } from '../env.ts';
import { HttpError, requireAuth } from '../middleware/auth.ts';

/** 冷静期天数 */
const DELETION_COOLDOWN_DAYS = 7;


/** 到期执行：单个账号的完整注销（一个事务） */
export const executeDeletion = async (accountId: string): Promise<void> => {
  await withTransaction(async (client) => {
    // 1. 锁定 profile
    const profile = await client.query<{ id: string; avatar_url: string | null }>(
      `SELECT id, avatar_url FROM profiles WHERE account_id = $1 FOR UPDATE`,
      [accountId]
    );
    if (profile.rowCount === 0) {
      // 无 profile（异常状态）：只删账号
      await client.query(`DELETE FROM accounts WHERE id = $1`, [accountId]);
      return;
    }
    const profileId = profile.rows[0].id;

    // 2. delete_content 模式：删文章（级联修订/标签/评论/收藏/通知/申诉）
    const modeRow = await client.query<{ deletion_mode: string }>(
      `SELECT deletion_mode FROM accounts WHERE id = $1`,
      [accountId]
    );
    const mode = modeRow.rows[0]?.deletion_mode ?? 'delete_content';

    if (mode === 'delete_content') {
      const postIds = await client.query<{ id: string }>(
        `SELECT id FROM posts WHERE author_id = $1`,
        [profileId]
      );
      const ids = postIds.rows.map((r) => r.id);

      if (ids.length > 0) {
        // 无外键的表先清
        await client.query(`DELETE FROM reports WHERE target_type = 'post' AND target_id = ANY($1::uuid[])`, [ids]);
        await client.query(`DELETE FROM moderation_events WHERE target_type = 'post' AND target_id = ANY($1::uuid[])`, [ids]);
        // 文章删除级联修订/标签/评论/收藏/通知/申诉
        await client.query(`DELETE FROM posts WHERE id = ANY($1::uuid[])`, [ids]);
      }

      // 本人在他人文章下的评论：软删除并抹除内容
      await client.query(
        `UPDATE comments SET deleted_at = now(),
            content = '这条评论已被删除，内容不再显示。'
          WHERE author_id = $1 AND deleted_at IS NULL`,
        [profileId]
      );
      await client.query(
        `DELETE FROM reports WHERE target_type = 'comment'
           AND target_id IN (SELECT id FROM comments WHERE author_id = $1)`,
        [profileId]
      );
      await client.query(
        `DELETE FROM moderation_events WHERE target_type = 'comment'
           AND target_id IN (SELECT id FROM comments WHERE author_id = $1)`,
        [profileId]
      );
    }

    // 3. 收藏与通知（两种模式都删）
    await client.query(`DELETE FROM favorites WHERE user_id = $1`, [profileId]);
    await client.query(`DELETE FROM notifications WHERE recipient_id = $1`, [profileId]);

    // 4. 权限回收（留痕）
    const perms = await client.query<{ permission_code: string }>(
      `SELECT permission_code FROM member_permissions WHERE user_id = $1 AND is_active`,
      [profileId]
    );
    await client.query(
      `UPDATE member_permissions
          SET is_active = false, revoked_at = now(), revoke_reason = '账号注销'
        WHERE user_id = $1 AND is_active`,
      [profileId]
    );
    for (const row of perms.rows) {
      await client.query(
        `INSERT INTO member_permission_events (user_id, actor_profile_id, permission_code, action, reason)
         VALUES ($1, $1, $2, 'revoked', '账号注销')`,
        [profileId, row.permission_code]
      );
    }

    // 5. 成员状态改为 removed（留痕）
    const membership = await client.query<{ status: string }>(
      `SELECT status FROM memberships WHERE user_id = $1 FOR UPDATE`,
      [profileId]
    );
    if (membership.rowCount) {
      const from = membership.rows[0].status;
      if (from !== 'removed') {
        await client.query(`UPDATE memberships SET status = 'removed' WHERE user_id = $1`, [profileId]);
        await client.query(
          `INSERT INTO membership_events (user_id, actor_profile_id, from_status, to_status, reason)
           VALUES ($1, $1, $2, 'removed', '账号注销')`,
          [profileId, from]
        );
      }
    }

    // 6. 删除头像文件（引用检查；失败不回滚）
    const avatarUrl = profile.rows[0].avatar_url;
    if (avatarUrl && avatarUrl.startsWith('/uploads/')) {
      const referenced = await client.query(
        `SELECT 1 FROM posts WHERE cover_image_path = $1 LIMIT 1`,
        [avatarUrl]
      );
      if (referenced.rowCount === 0) {
        const file = resolve(process.cwd(), env.uploadDir, avatarUrl.replace('/uploads/', ''));
        await unlink(file).catch(() => {});
        await client.query(`DELETE FROM uploads WHERE path = $1`, [avatarUrl]);
      }
    }

    // 7. 匿名化资料
    await client.query(
      `UPDATE profiles
          SET username = 'deleted-' || substr(md5(random()::text), 1, 8),
              display_name = '已注销用户',
              avatar_url = NULL,
              bio = NULL,
              is_anonymized = true,
              anonymized_at = now()
        WHERE id = $1`,
      [profileId]
    );

    // 8. 删除账号（级联会话与重置码；profiles.account_id 置空）
    await client.query(`DELETE FROM accounts WHERE id = $1`, [accountId]);
  });
};

/** 查询并执行所有到期注销 */
export const processDueDeletions = async (): Promise<number> => {
  const due = await query<{ id: string }>(
    `SELECT id FROM accounts
      WHERE deletion_scheduled_at IS NOT NULL AND deletion_scheduled_at <= now()`
  );
  let processed = 0;
  for (const row of due.rows) {
    try {
      await executeDeletion(row.id);
      processed++;
    } catch (error) {
      // 单个失败不影响其他账号；下轮重试
      console.error(`[deletion] 账号 ${row.id} 注销执行失败:`, (error as Error).message);
    }
  }
  return processed;
};

export default async function accountDeletionRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: requireAuth };

  /** 注销状态 */
  app.get('/', guard, async (request) => {
    const accountId = request.actor!.accountId;
    const row = await queryOne<{ deletion_requested_at: Date; deletion_scheduled_at: Date; deletion_mode: string }>(
      `SELECT deletion_requested_at, deletion_scheduled_at, deletion_mode
         FROM accounts WHERE id = $1`,
      [accountId]
    );
    return {
      deletion:
        row && row.deletion_requested_at
          ? {
              requestedAt: row.deletion_requested_at,
              scheduledAt: row.deletion_scheduled_at,
              mode: row.deletion_mode,
            }
          : null,
    };
  });

  /** 申请注销 */
  app.post('/', guard, async (request, reply) => {
    const actor = request.actor!;
    const accountId = actor.accountId;
    const userId = actor.profileId!;
    if (!userId) throw new HttpError(403, 'no_profile', '账号尚未完成社区注册');

    const schema = z.object({
      password: z.string().min(1).max(200),
      username: z.string().trim().min(1).max(32),
      mode: z.enum(['delete_content', 'keep_anonymized']),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    const { password, username, mode } = parsed.data;

    // 1. 密码校验
    const account = await queryOne<{ password_hash: string }>(
      `SELECT password_hash FROM accounts WHERE id = $1`,
      [accountId]
    );
    const ok = account && (await verifyPassword(password, account.password_hash));
    if (!ok) throw new HttpError(401, 'invalid_password', '密码或用户名不正确');

    // 2. 用户名一致性（大小写不敏感）
    if (username.toLowerCase() !== (actor.username ?? '').toLowerCase()) {
      throw new HttpError(400, 'validation', '密码或用户名不正确');
    }

    // 3. 已有申请 → 409
    const existing = await queryOne<{ deletion_requested_at: Date }>(
      `SELECT deletion_requested_at FROM accounts WHERE id = $1 AND deletion_requested_at IS NOT NULL`,
      [accountId]
    );
    if (existing) throw new HttpError(409, 'already_requested', '已有待执行的注销申请');

    // 4. 最后一位成员管理员保护
    const otherManager = await query(
      `SELECT 1
         FROM member_permissions mp
         JOIN memberships m ON m.user_id = mp.user_id
        WHERE mp.permission_code = 'manage_members' AND mp.is_active AND mp.revoked_at IS NULL
          AND m.status = 'active' AND mp.user_id <> $1
        LIMIT 1`,
      [userId]
    );
    if (otherManager.rowCount === 0) {
      throw new HttpError(409, 'last_manager', '你是最后一位成员管理员，请先把成员管理权授予其他成员');
    }

    // 5. 写入申请
    await query(
      `UPDATE accounts
          SET deletion_requested_at = now(),
              deletion_scheduled_at = now() + ($2 || ' days')::interval,
              deletion_mode = $3
        WHERE id = $1`,
      [accountId, String(DELETION_COOLDOWN_DAYS), mode]
    );

    const scheduledAt = new Date(Date.now() + DELETION_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
    return reply.status(201).send({
      requestedAt: new Date().toISOString(),
      scheduledAt: scheduledAt.toISOString(),
    });
  });

  /** 撤销申请（需密码） */
  app.post('/cancel', guard, async (request) => {
    const actor = request.actor!;
    const accountId = actor.accountId;

    const schema = z.object({ password: z.string().min(1).max(200) });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');

    const account = await queryOne<{ password_hash: string; deletion_requested_at: Date }>(
      `SELECT password_hash, deletion_requested_at FROM accounts WHERE id = $1`,
      [accountId]
    );
    if (!account || !account.deletion_requested_at) throw new HttpError(404, 'not_found', '没有待执行的注销申请');

    const ok = await verifyPassword(parsed.data.password, account.password_hash);
    if (!ok) throw new HttpError(401, 'invalid_password', '密码不正确');

    await query(
      `UPDATE accounts
          SET deletion_requested_at = NULL, deletion_scheduled_at = NULL, deletion_mode = NULL
        WHERE id = $1`,
      [accountId]
    );
    return { ok: true };
  });
}