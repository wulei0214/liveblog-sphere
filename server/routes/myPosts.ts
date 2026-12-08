/**
 * 我的文章管理（M1-05 归档与回收站）
 *
 * 与列表接口的区别：这里返回自己的全部文章（含草稿、归档、软删除），
 * 供「我的文章」页面做归档、恢复等操作。
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne } from '../db.ts';
import { HttpError, requireMember } from '../middleware/auth.ts';
// @ts-expect-error archiver 无类型声明，接口由实际用法保证
import archiver from 'archiver';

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
  /** 导出单篇文章（Markdown，S-06） */
  app.get('/export/:id', { preHandler: requireMember }, async (request, reply) => {
    const authorId = request.actor!.profileId!;
    const { id } = request.params as { id: string };

    const post = await queryOne(
      `SELECT p.title, p.slug, p.content_markdown, p.published_at, p.created_at,
              pr.username AS author_username, pr.display_name AS author_display_name,
              c.name AS category_name,
              COALESCE((SELECT string_agg(t.name, ' ' ORDER BY t.name)
                          FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                         WHERE pt.post_id = p.id), '') AS tag_names
         FROM posts p
         JOIN profiles pr ON pr.id = p.author_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.id = $1 AND p.author_id = $2 AND p.deleted_at IS NULL`,
      [id, authorId]
    );
    if (!post) throw new HttpError(404, 'not_found', '文章不存在');

    // 组装 Markdown：元信息头 + 正文
    const date = post.published_at ?? post.created_at;
    const header = [
      `# ${post.title}`,
      '',
      `- 作者：${post.author_display_name || post.author_username}`,
      `- 分类：${post.category_name ?? '无'}`,
      `- 标签：${post.tag_names || '无'}`,
      `- 时间：${new Date(date).toISOString()}`,
      '',
      '---',
      '',
    ].join('\n');

    const md = header + post.content_markdown + '\n';
    const filename = `${post.slug}.md`;

    reply
      .header('Content-Type', 'text/markdown; charset=utf-8')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    return reply.send(md);
  });}