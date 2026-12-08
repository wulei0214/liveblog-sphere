/**
 * 我的文章管理（M1-05 归档与回收站）
 *
 * 与列表接口的区别：这里返回自己的全部文章（含草稿、归档、软删除），
 * 供「我的文章」页面做归档、恢复等操作。
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query } from '../db.ts';
import { requireMember } from '../middleware/auth.ts';

export default async function myPostRoutes(app: FastifyInstance): Promise<void> {
  /** 我的文章（按状态分组） */
  app.get('/mine', { preHandler: requireMember }, async (request) => {
    const authorId = request.actor!.profileId!;
    const q = z
      .object({
        /** draft | published | archived | deleted */
        bucket: z.enum(['draft', 'published', 'archived', 'deleted']).default('published'),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .safeParse(request.query);
    const { bucket, limit } = q.success ? q.data : { bucket: 'published', limit: 50 };

    // 不同 bucket 对应不同 where 条件
    const condition: Record<typeof bucket, string> = {
      draft: `p.status = 'draft' AND p.deleted_at IS NULL`,
      published: `p.status = 'published' AND p.deleted_at IS NULL`,
      archived: `p.status = 'archived' AND p.deleted_at IS NULL`,
      deleted: `p.deleted_at IS NOT NULL`,
    };

    const result = await query(
      `SELECT p.id, p.title, p.slug, p.excerpt, p.status, p.visibility,
              p.cover_image_path, p.published_at, p.created_at, p.updated_at, p.deleted_at,
              p.category_id, c.name AS category_name
         FROM posts p
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.author_id = $1 AND ${condition[bucket]}
        ORDER BY COALESCE(p.published_at, p.created_at) DESC
        LIMIT $2`,
      [authorId, limit]
    );

    // 各 bucket 计数（前端显示标签数字）
    const counts = await query<{ bucket: string; n: number }>(
      `SELECT 'draft' AS bucket, count(*)::int AS n FROM posts WHERE author_id = $1 AND status = 'draft' AND deleted_at IS NULL
       UNION ALL SELECT 'published', count(*)::int FROM posts WHERE author_id = $1 AND status = 'published' AND deleted_at IS NULL
       UNION ALL SELECT 'archived', count(*)::int FROM posts WHERE author_id = $1 AND status = 'archived' AND deleted_at IS NULL
       UNION ALL SELECT 'deleted', count(*)::int FROM posts WHERE author_id = $1 AND deleted_at IS NOT NULL`,
      [authorId]
    );

    const countMap = Object.fromEntries(counts.rows.map((r) => [r.bucket, r.n]));

    return {
      items: result.rows,
      counts: {
        draft: countMap.draft ?? 0,
        published: countMap.published ?? 0,
        archived: countMap.archived ?? 0,
        deleted: countMap.deleted ?? 0,
      },
    };
  });
}