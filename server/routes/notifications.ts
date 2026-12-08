/**
 * 通知（C-13）
 *
 * 两类：reply（有人回复了我）、moderation（我的内容被治理）。
 * 通知由数据库触发器（回复）与治理流程（隐藏/恢复）写入。
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne } from '../db.ts';
import { HttpError, requireAuth } from '../middleware/auth.ts';

export default async function notificationRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: requireAuth };

  /** 未读数量 */
  app.get('/unread-count', guard, async (request) => {
    const userId = request.actor!.profileId!;
    const row = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM notifications WHERE recipient_id = $1 AND read_at IS NULL`,
      [userId]
    );
    return { count: row?.n ?? 0 };
  });

  /** 通知列表 */
  app.get('/', guard, async (request) => {
    const userId = request.actor!.profileId!;
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(50) })
      .safeParse(request.query);
    const limit = q.success ? q.data.limit : 50;

    const result = await query(
      `SELECT n.id, n.type, n.payload, n.read_at, n.created_at,
              p.username AS actor_username, p.display_name AS actor_display_name,
              post.id AS post_uuid, post.title AS post_title
         FROM notifications n
         LEFT JOIN profiles p ON p.id = n.actor_id
         LEFT JOIN posts post ON post.id = n.post_id
        WHERE n.recipient_id = $1
        ORDER BY n.created_at DESC
        LIMIT $2`,
      [userId, limit]
    );

    return { items: result.rows, unread: result.rows.filter((r) => r.read_at === null).length };
  });

  /** 标记单条已读 */
  app.post('/:id/read', guard, async (request) => {
    const { id } = request.params as { id: string };
    const userId = request.actor!.profileId!;
    const result = await query(
      `UPDATE notifications SET read_at = now()
        WHERE id = $1 AND recipient_id = $2 AND read_at IS NULL`,
      [id, userId]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '通知不存在');
    return { ok: true };
  });

  /** 全部标记已读 */
  app.post('/read-all', guard, async (request) => {
    const userId = request.actor!.profileId!;
    const result = await query(
      `UPDATE notifications SET read_at = now()
        WHERE recipient_id = $1 AND read_at IS NULL`,
      [userId]
    );
    return { ok: true, marked: result.rowCount ?? 0 };
  });
}