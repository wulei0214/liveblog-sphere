/**
 * 邀请路由（仅 manage_members 可用）
 *
 * 邀请码为纯 bearer token：明文只在创建响应中返回一次，数据库只存 SHA-256。
 */
import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { HttpError, requirePermission } from '../middleware/auth.ts';

const createSchema = z.object({
  /** 有效天数，默认 7，最长 30 */
  expiresInDays: z.coerce.number().int().min(1).max(30).default(7),
  note: z.string().trim().max(200).optional(),
});

/**
 * 生成缩短版邀请码：13 字节随机 → 20 字符 Crockford Base32。
 * 排除 I/L、O、U 等易混淆字符，展示与手输都不易出错；
 * 13 字节 ≈ 104 bit 熵，对抗离线穷举（服务端还有 verify 限流）绰绰有余。
 */
const INVITE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford，无 I L O U
function generateInvitationCode(): string {
  const bytes = randomBytes(13);
  // 将 13 字节（104 bit）映射到 20 字符 × 5 bit = 100 bit，剩余位丢弃
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let code = '';
  for (let i = 0; i < 20; i++) {
    code += INVITE_ALPHABET[Number(bits & 31n)];
    bits >>= 5n;
  }
  return code;
}

export default async function invitationRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: requirePermission('manage_members') };

  /** 生成邀请码（返回明文一次） */
  app.post('/', guard, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body ?? {});
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { expiresInDays, note } = parsed.data;
    const creatorId = request.actor!.profileId!;

    // 缩短版邀请码：13 字节 → 20 字符 Crockford Base32（无易混淆字符）
    const code = generateInvitationCode();
    const codeHash = createHash('sha256').update(code).digest('hex');

    const invitation = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: string; expires_at: Date }>(
        `INSERT INTO invitations (code_hash, created_by, expires_at, note)
         VALUES ($1, $2, now() + ($3 || ' days')::interval, $4)
         RETURNING id, expires_at`,
        [codeHash, creatorId, String(expiresInDays), note ?? null]
      );
      const row = inserted.rows[0];
      await client.query(
        `INSERT INTO invitation_events (invitation_id, actor_profile_id, action, detail)
         VALUES ($1, $2, 'created', jsonb_build_object('expiresInDays', $3::int))`,
        [row.id, creatorId, expiresInDays]
      );
      return row;
    });

    return reply.status(201).send({
      id: invitation.id,
      // 明文仅此一次，之后无法再取回
      code,
      expiresAt: invitation.expires_at,
    });
  });

  /** 列表（不含明文码） */
  app.get('/', guard, async () => {
    const result = await query(
      `SELECT i.id, i.created_at, i.expires_at, i.claimed_at, i.revoked_at, i.expired_at, i.note,
              c.username AS created_by_username,
              cl.username AS claimed_by_username,
              CASE
                WHEN i.claimed_at IS NOT NULL THEN 'claimed'
                WHEN i.revoked_at IS NOT NULL THEN 'revoked'
                WHEN i.expired_at IS NOT NULL OR i.expires_at <= now() THEN 'expired'
                ELSE 'pending'
              END AS status
         FROM invitations i
         JOIN profiles c ON c.id = i.created_by
         LEFT JOIN profiles cl ON cl.id = i.claimed_by
        ORDER BY i.created_at DESC
        LIMIT 100`
    );
    return { items: result.rows };
  });

  /** 撤销（仅 pending 可撤销） */
  app.post('/:id/revoke', guard, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;

    const result = await query(
      `UPDATE invitations
          SET revoked_by = $2, revoked_at = now()
        WHERE id = $1 AND claimed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL
        RETURNING id`,
      [id, actorId]
    );
    if (result.rowCount === 0) throw new HttpError(409, 'conflict', '邀请不存在或已处于终态');

    await query(
      `INSERT INTO invitation_events (invitation_id, actor_profile_id, action) VALUES ($1, $2, 'revoked')`,
      [id, actorId]
    );
    return { ok: true };
  });

  /** 校验邀请码是否可用（注册页预检查，不消费） */
  app.post('/verify', async (request) => {
    const schema = z.object({ code: z.string().trim().min(8).max(200) });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '邀请码格式不正确');

    const codeHash = createHash('sha256').update(parsed.data.code).digest('hex');
    const row = await queryOne<{ expires_at: Date; claimed_at: Date | null; revoked_at: Date | null }>(
      `SELECT expires_at, claimed_at, revoked_at FROM invitations WHERE code_hash = $1`,
      [codeHash]
    );
    if (!row) return { valid: false, reason: 'invalid' };
    if (row.revoked_at) return { valid: false, reason: 'revoked' };
    if (row.claimed_at) return { valid: false, reason: 'used' };
    if (new Date(row.expires_at) <= new Date()) return { valid: false, reason: 'expired' };
    return { valid: true };
  });
}
