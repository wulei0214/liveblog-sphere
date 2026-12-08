/**
 * 申诉（S-03）：作者对内容治理结果提出申诉，管理员答复
 *
 * 规则：
 * - 只有文章作者可申诉自己的文章
 * - 同一篇文章同时只有一条待处理申诉
 * - 申诉理由 4–1000 字
 * - 答复后作者收到通知
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { HttpError, requireMember, requirePermission } from '../middleware/auth.ts';

const createSchema = z.object({
  reason: z.string().trim().min(4, '申诉理由至少 4 个字').max(1000),
});

const resolveSchema = z.object({
  approved: z.boolean(),
  note: z.string().trim().max(1000).optional(),
});

export default async function appealRoutes(app: FastifyInstance): Promise<void> {
  /** 我的文章的申诉状态 */
  app.get('/post/:postId', { preHandler: requireMember }, async (request) => {
    const { postId } = request.params as { postId: string };
    const userId = request.actor!.profileId!;

    // 只有作者能查看自己文章的申诉
    const own = await queryOne(`SELECT 1 FROM posts WHERE id = $1 AND author_id = $2`, [postId, userId]);
    if (!own) throw new HttpError(403, 'forbidden', '只有文章作者可以查看申诉');

    const appeal = await queryOne(
      `SELECT id, status, reason, resolution_note, resolved_at, created_at
         FROM appeals WHERE post_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [postId]
    );
    return { appeal: appeal ?? null };
  });

  /** 提交申诉（文章作者） */
  app.post('/post/:postId', { preHandler: requireMember }, async (request, reply) => {
    const { postId } = request.params as { postId: string };
    const userId = request.actor!.profileId!;

    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');

    const post = await queryOne<{ author_id: string; title: string }>(
      `SELECT author_id, title FROM posts WHERE id = $1`,
      [postId]
    );
    if (!post) throw new HttpError(404, 'not_found', '文章不存在');
    if (post.author_id !== userId) throw new HttpError(403, 'forbidden', '只有文章作者可以申诉');

    const pending = await queryOne(
      `SELECT 1 FROM appeals WHERE post_id = $1 AND status = 'pending'`,
      [postId]
    );
    if (pending) throw new HttpError(409, 'conflict', '这篇文章已有待处理的申诉');

    const created = await queryOne<{ id: string; created_at: Date }>(
      `INSERT INTO appeals (post_id, appellant_id, reason) VALUES ($1, $2, $3)
       RETURNING id, created_at`,
      [postId, userId, parsed.data.reason]
    );

    return reply.status(201).send({ id: created!.id, createdAt: created!.created_at });
  });

  /** 待处理申诉列表（内容管理员） */
  app.get('/admin', { preHandler: requirePermission('moderate_content') }, async () => {
    const result = await query(
      `SELECT a.id, a.post_id, a.reason, a.created_at,
              p.title AS post_title,
              ap.username AS appellant_username
         FROM appeals a
         JOIN posts p ON p.id = a.post_id
         JOIN profiles ap ON ap.id = a.appellant_id
        WHERE a.status = 'pending'
        ORDER BY a.created_at DESC
        LIMIT 100`
    );
    return { items: result.rows };
  });

  /** 答复申诉（内容管理员） */
  app.post('/:id/resolve', { preHandler: requirePermission('moderate_content') }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;

    const parsed = resolveSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { approved, note } = parsed.data;

    const appeal = await queryOne<{ post_id: string; appellant_id: string; status: string }>(
      `SELECT post_id, appellant_id, status FROM appeals WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (!appeal) throw new HttpError(404, 'not_found', '申诉不存在');
    if (appeal.status !== 'pending') throw new HttpError(409, 'conflict', '申诉已处理');

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE appeals
            SET status = $2, resolved_by = $3, resolved_at = now(), resolution_note = $4
          WHERE id = $1`,
        [id, approved ? 'approved' : 'rejected', actorId, note ?? null]
      );

      // 若申诉通过且文章当前被隐藏 → 自动恢复
      if (approved) {
        const post = await client.query<{ hidden_at: Date | null; title: string }>(
          `SELECT hidden_at, title FROM posts WHERE id = $1`,
          [appeal.post_id]
        );
        if (post.rowCount && post.rows[0].hidden_at) {
          await client.query(
            `UPDATE posts SET hidden_at = NULL, hidden_reason = NULL, hidden_by = NULL WHERE id = $1`,
            [appeal.post_id]
          );
          await client.query(
            `INSERT INTO moderation_events (target_type, target_id, actor_id, action, reason)
             VALUES ('post', $1, $2, 'restored', $3)`,
            [appeal.post_id, actorId, `申诉通过：${note ?? ''}`.trim()]
          );
        }
      }

      // 通知作者答复结果
      await client.query(
        `INSERT INTO notifications (recipient_id, type, post_id, payload)
         VALUES ($1::uuid, 'moderation', $2::uuid, jsonb_build_object(
           'action', 'appeal_' || $3::text,
           'note', $4::text
         ))`,
        [appeal.appellant_id, appeal.post_id, approved ? 'approved' : 'rejected', note ?? null]
      );
    });

    return { ok: true, message: approved ? '申诉已通过，文章已恢复' : '申诉已驳回' };
  });
}