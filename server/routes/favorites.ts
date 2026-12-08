/**
 * 私人收藏（M1-04）
 *
 * 依据：PRD「收藏是私人关系，独立于点赞；仅本人可读写」
 *
 * 规则：
 * - 只能收藏 active 成员可见的已发布文章
 * - 收藏关系仅本人可读；管理员无越权
 * - 重复收藏幂等
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne } from '../db.ts';
import { HttpError, requireMember } from '../middleware/auth.ts';

export default async function favoriteRoutes(app: FastifyInstance): Promise<void> {
  /** 我的收藏列表 */
  app.get('/', { preHandler: requireMember }, async (request) => {
    const userId = request.actor!.profileId!;
    const result = await query(
      `SELECT f.post_id, f.created_at,
              p.title, p.slug, p.excerpt, p.status, p.visibility,
              p.cover_image_path, p.published_at, p.created_at AS post_created_at,
              p.author_id, pr.username AS author_username, pr.display_name AS author_display_name
         FROM favorites f
         JOIN posts p ON p.id = f.post_id
         JOIN profiles pr ON pr.id = p.author_id
        WHERE f.user_id = $1
          AND p.deleted_at IS NULL
          AND p.status = 'published'
        ORDER BY f.created_at DESC
        LIMIT 100`,
      [userId]
    );
    return { items: result.rows };
  });

  /** 收藏 / 取消收藏（幂等切换） */
  app.post('/:postId/toggle', { preHandler: requireMember }, async (request) => {
    const { postId } = request.params as { postId: string };
    const userId = request.actor!.profileId!;

    const parsed = z.string().uuid().safeParse(postId);
    if (!parsed.success) throw new HttpError(400, 'invalid_argument', '文章 ID 格式不正确');

    // 只能收藏可见的已发布文章
    const post = await queryOne<{ id: string }>(
      `SELECT id FROM posts
        WHERE id = $1 AND deleted_at IS NULL AND status = 'published'`,
      [postId]
    );
    if (!post) throw new HttpError(404, 'not_found', '文章不存在或不可收藏');

    const existing = await queryOne<{ post_id: string }>(
      `SELECT post_id FROM favorites WHERE user_id = $1 AND post_id = $2`,
      [userId, postId]
    );

    if (existing) {
      await query(`DELETE FROM favorites WHERE user_id = $1 AND post_id = $2`, [userId, postId]);
      return { favorited: false };
    }

    await query(
      `INSERT INTO favorites (user_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, postId]
    );
    return { favorited: true };
  });

  /** 某文章的收藏状态（本人视角） */
  app.get('/:postId/status', { preHandler: requireMember }, async (request) => {
    const { postId } = request.params as { postId: string };
    const userId = request.actor!.profileId!;
    const row = await queryOne<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM favorites WHERE user_id = $1 AND post_id = $2) AS ok`,
      [userId, postId]
    );
    return { favorited: row?.ok ?? false };
  });
}