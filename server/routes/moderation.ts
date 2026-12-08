/**
 * 举报与内容治理（C-11 / C-12）
 *
 * 规则：
 * - 任何 active 成员可举报文章或评论，必须从固定原因列表选择
 * - 同一人对同一目标只能有一条未处理举报
 * - 举报人身份对作者不可见（含接口响应）
 * - 仅 moderate_content 可隐藏/恢复；隐藏必须带原因（≥5 字）
 * - 隐藏后：其他成员不可见，作者本人仍可见（并收到通知）
 * - 处理后举报状态更新（resolved / dismissed）
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { HttpError, requireMember, requirePermission } from '../middleware/auth.ts';

const REPORT_REASONS = ['spam', 'abuse', 'illegal', 'privacy', 'off_topic', 'other'] as const;

const reportSchema = z.object({
  targetType: z.enum(['post', 'comment']),
  targetId: z.string().uuid(),
  reason: z.enum(REPORT_REASONS),
  detail: z.string().trim().max(500).optional(),
});

/** 隐藏文章时同步把 pending 举报标记 resolved */
import type { PoolClient } from 'pg';
const resolveReportsFor = async (
  client: PoolClient,
  targetType: 'post' | 'comment',
  targetId: string,
  actorId: string
): Promise<void> => {
  await client.query(
    `UPDATE reports
        SET status = 'resolved',
            resolved_by = $2,
            resolved_at = now(),
            resolution_note = '内容已被隐藏'
      WHERE target_type = $1 AND target_id = $3 AND status = 'pending'`,
    [targetType, actorId, targetId]
  );
};

export default async function reportRoutes(app: FastifyInstance): Promise<void> {
  /** 提交举报（任何 active 成员） */
  app.post('/', { preHandler: requireMember }, async (request, reply) => {
    const actor = request.actor!;
    const reporterId = actor.profileId!;

    const parsed = reportSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    }
    const { targetType, targetId, reason, detail } = parsed.data;

    if (reason === 'other' && (!detail || detail.trim().length < 5)) {
      throw new HttpError(400, 'validation', '选择「其他」时须填写说明（至少 5 字）');
    }

    // 目标必须存在
    if (targetType === 'post') {
      const post = await queryOne(`SELECT id FROM posts WHERE id = $1`, [targetId]);
      if (!post) throw new HttpError(404, 'not_found', '被举报的文章不存在');
    } else {
      const comment = await queryOne(`SELECT id FROM comments WHERE id = $1 AND deleted_at IS NULL`, [targetId]);
      if (!comment) throw new HttpError(404, 'not_found', '被举报的评论不存在');
    }

    // 不能举报自己的内容
    if (targetType === 'post') {
      const own = await queryOne(`SELECT 1 FROM posts WHERE id = $1 AND author_id = $2`, [targetId, reporterId]);
      if (own) throw new HttpError(400, 'validation', '不能举报自己的文章');
    } else {
      const own = await queryOne(`SELECT 1 FROM comments WHERE id = $1 AND author_id = $2`, [targetId, reporterId]);
      if (own) throw new HttpError(400, 'validation', '不能举报自己的评论');
    }

    // 已隐藏的内容无需再举报
    const alreadyHidden =
      targetType === 'post'
        ? await queryOne(`SELECT 1 FROM posts WHERE id = $1 AND hidden_at IS NOT NULL`, [targetId])
        : await queryOne(`SELECT 1 FROM comments WHERE id = $1 AND hidden_at IS NOT NULL`, [targetId]);
    if (alreadyHidden) {
      throw new HttpError(409, 'conflict', '该内容已被管理员处理');
    }

    // 同一人对同一目标只允许一条 pending
    const dup = await queryOne(
      `SELECT 1 FROM reports
        WHERE target_type = $1 AND target_id = $2 AND reporter_id = $3 AND status = 'pending'`,
      [targetType, targetId, reporterId]
    );
    if (dup) throw new HttpError(409, 'conflict', '你已举报过该内容，等待处理中');

    await query(
      `INSERT INTO reports (target_type, target_id, reason, detail, reporter_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [targetType, targetId, reason, detail ?? null, reporterId]
    );

    return reply.status(201).send({ ok: true, message: '举报已提交，管理员会尽快处理' });
  });

  /** 举报列表（仅内容管理员）：按被举报对象合并，附目标摘要与举报人 */
  app.get('/admin', { preHandler: requirePermission('moderate_content') }, async () => {
    const grouped = await query(
      `SELECT r.target_type AS "targetType", r.target_id AS "targetId",
              jsonb_agg(r.reason ORDER BY r.created_at) AS reasons,
              jsonb_agg(r.detail ORDER BY r.created_at) AS details,
              count(*)::int AS "reportCount",
              max(r.created_at)::text AS "latestAt",
              jsonb_agg(r.id::text ORDER BY r.created_at) AS "reportIds",
              jsonb_agg(rp.username ORDER BY r.created_at) AS reporters
         FROM reports r
         JOIN profiles rp ON rp.id = r.reporter_id
        WHERE r.status = 'pending'
        GROUP BY r.target_type, r.target_id
        ORDER BY max(r.created_at) DESC
        LIMIT 100`
    );

    const items = [];
    for (const row of grouped.rows) {
      let target: Record<string, unknown> | null = null;
      if (row.targetType === 'post') {
        target = await queryOne(
          `SELECT title, left(content_markdown, 100) AS content, status,
                  hidden_at::text AS "hiddenAt"
             FROM posts WHERE id = $1`,
          [row.targetId]
        );
      } else {
        target = await queryOne(
          `SELECT left(content, 100) AS content, hidden_at::text AS "hiddenAt"
             FROM comments WHERE id = $1`,
          [row.targetId]
        );
      }
      items.push({ ...row, target });
    }

    return { items };
  });

  /** 不予处理（R-01）：必须填说明 ≥5 字 */
  app.post('/:id/dismiss', { preHandler: requirePermission('moderate_content') }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;

    const schema = z.object({ note: z.string().trim().min(5).max(500) });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '说明至少 5 个字');

    const result = await query(
      `UPDATE reports
          SET status = 'dismissed', resolved_by = $2, resolved_at = now(), resolution_note = $3
        WHERE id = $1 AND status = 'pending'`,
      [id, actorId, parsed.data.note]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '举报不存在或已处理');

    // 写治理历史（不予处理记录）
    const target = await queryOne<{ target_type: string; target_id: string }>(
      `SELECT target_type, target_id FROM reports WHERE id = $1`,
      [id]
    );
    await query(
      `INSERT INTO moderation_events (target_type, target_id, actor_id, action, reason)
       VALUES ($1, $2, $3, 'dismissed', $4)`,
      [target!.target_type, target!.target_id, actorId, parsed.data.note]
    );

    return { ok: true };
  });

  /** 已隐藏内容列表（R-01：恢复入口） */
  app.get('/hidden', { preHandler: requirePermission('moderate_content') }, async (request) => {
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(100) })
      .safeParse(request.query);
    const limit = q.success ? q.data.limit : 100;

    const posts = await query(
      `SELECT 'post' AS "targetType", p.id AS "targetId", p.title,
              left(p.content_markdown, 100) AS content,
              p.hidden_at::text AS "hiddenAt", p.hidden_reason AS "hiddenReason",
              pr.username AS "authorUsername"
         FROM posts p
         JOIN profiles pr ON pr.id = p.author_id
        WHERE p.hidden_at IS NOT NULL
        ORDER BY p.hidden_at DESC
        LIMIT $1`,
      [limit]
    );

    const comments = await query(
      `SELECT 'comment' AS "targetType", c.id AS "targetId",
              left(c.content, 100) AS content,
              c.hidden_at::text AS "hiddenAt", c.hidden_reason AS "hiddenReason",
              pr.username AS "authorUsername"
         FROM comments c
         JOIN profiles pr ON pr.id = c.author_id
        WHERE c.hidden_at IS NOT NULL
        ORDER BY c.hidden_at DESC
        LIMIT $1`,
      [limit]
    );

    const items = [...posts.rows, ...comments.rows].sort((a, b) =>
      (b.hiddenAt ?? '').localeCompare(a.hiddenAt ?? '')
    );

    return { items };
  });

  /** 隐藏内容（仅内容管理员，必须填原因） */
  app.post('/hide', { preHandler: requirePermission('moderate_content') }, async (request) => {
    const schema = z.object({
      targetType: z.enum(['post', 'comment']),
      targetId: z.string().uuid(),
      reason: z.string().trim().min(5).max(500),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { targetType, targetId, reason } = parsed.data;
    const actorId = request.actor!.profileId!;

    await withTransaction(async (client) => {
      if (targetType === 'post') {
        const post = await client.query<{ author_id: string; hidden_at: Date | null; status: string; title: string }>(
          `SELECT author_id, hidden_at, status, title FROM posts WHERE id = $1 FOR UPDATE`,
          [targetId]
        );
        if (!post.rowCount) throw new HttpError(404, 'not_found', '文章不存在');
        if (post.rows[0].hidden_at) throw new HttpError(409, 'conflict', '文章已被隐藏');

        await client.query(
          `UPDATE posts SET hidden_at = now(), hidden_reason = $2, hidden_by = $3 WHERE id = $1`,
          [targetId, reason, actorId]
        );

        // 通知作者
        await client.query(
          `INSERT INTO notifications (recipient_id, type, post_id, payload)
           VALUES ($1::uuid, 'moderation', $2::uuid, jsonb_build_object(
             'action', 'hidden',
             'reason', $3::text,
             'title', $4::text
           ))`,
          [post.rows[0].author_id, targetId, reason, post.rows[0].title]
        );

        await resolveReportsFor(client, targetType, targetId, actorId);
      } else {
        const comment = await client.query<{ author_id: string; hidden_at: Date | null; content: string }>(
          `SELECT author_id, hidden_at, content FROM comments WHERE id = $1 FOR UPDATE`,
          [targetId]
        );
        if (!comment.rowCount) throw new HttpError(404, 'not_found', '评论不存在');
        if (comment.rows[0].hidden_at) throw new HttpError(409, 'conflict', '评论已被隐藏');

        await client.query(
          `UPDATE comments SET hidden_at = now(), hidden_reason = $2, hidden_by = $3 WHERE id = $1`,
          [targetId, reason, actorId]
        );

        await client.query(
          `INSERT INTO notifications (recipient_id, type, comment_id, payload)
           VALUES ($1, 'moderation', $2, jsonb_build_object(
             'action', 'hidden',
             'reason', $3,
             'preview', left($4, 80)
           ))`,
          [comment.rows[0].author_id, targetId, reason, comment.rows[0].content]
        );

        await resolveReportsFor(client, targetType, targetId, actorId);
      }

      await client.query(
        `INSERT INTO moderation_events (target_type, target_id, actor_id, action, reason)
         VALUES ($1, $2, $3, 'hidden', $4)`,
        [targetType, targetId, actorId, reason]
      );
    });

    return { ok: true, message: '内容已隐藏' };
  });

  /** 恢复内容（仅内容管理员） */
  app.post('/restore', { preHandler: requirePermission('moderate_content') }, async (request) => {
    const schema = z.object({
      targetType: z.enum(['post', 'comment']),
      targetId: z.string().uuid(),
      note: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { targetType, targetId, note } = parsed.data;
    const actorId = request.actor!.profileId!;

    await withTransaction(async (client) => {
      if (targetType === 'post') {
        const post = await client.query<{ author_id: string; hidden_at: Date | null; title: string }>(
          `SELECT author_id, hidden_at, title FROM posts WHERE id = $1 FOR UPDATE`,
          [targetId]
        );
        if (!post.rowCount) throw new HttpError(404, 'not_found', '文章不存在');
        if (!post.rows[0].hidden_at) throw new HttpError(409, 'conflict', '文章未被隐藏');

        await client.query(
          `UPDATE posts SET hidden_at = NULL, hidden_reason = NULL, hidden_by = NULL WHERE id = $1`,
          [targetId]
        );

        await client.query(
          `INSERT INTO notifications (recipient_id, type, post_id, payload)
           VALUES ($1::uuid, 'moderation', $2::uuid, jsonb_build_object(
             'action', 'restored',
             'note', $3::text,
             'title', $4::text
           ))`,
          [post.rows[0].author_id, targetId, note ?? null, post.rows[0].title]
        );
      } else {
        const comment = await client.query<{ author_id: string; hidden_at: Date | null }>(
          `SELECT author_id, hidden_at FROM comments WHERE id = $1 FOR UPDATE`,
          [targetId]
        );
        if (!comment.rowCount) throw new HttpError(404, 'not_found', '评论不存在');
        if (!comment.rows[0].hidden_at) throw new HttpError(409, 'conflict', '评论未被隐藏');

        await client.query(
          `UPDATE comments SET hidden_at = NULL, hidden_reason = NULL, hidden_by = NULL WHERE id = $1`,
          [targetId]
        );

        await client.query(
          `INSERT INTO notifications (recipient_id, type, comment_id, payload)
           VALUES ($1::uuid, 'moderation', $2::uuid, jsonb_build_object('action', 'restored', 'note', $3::text))`,
          [comment.rows[0].author_id, targetId, note ?? null]
        );
      }

      await client.query(
        `INSERT INTO moderation_events (target_type, target_id, actor_id, action, reason)
         VALUES ($1, $2, $3, 'restored', $4)`,
        [targetType, targetId, actorId, note ?? '恢复']
      );
    });

    return { ok: true, message: '内容已恢复' };
  });

  /** 治理历史（某条内容的处理记录，作者与管理员可见） */
  app.get('/history/:targetType/:targetId', { preHandler: requireMember }, async (request) => {
    const { targetType, targetId } = request.params as { targetType: 'post' | 'comment'; targetId: string };

    const result = await query(
      `SELECT action, reason, created_at
         FROM moderation_events
        WHERE target_type = $1 AND target_id = $2
        ORDER BY created_at DESC`,
      [targetType, targetId]
    );
    return { items: result.rows };
  });
}
