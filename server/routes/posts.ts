/**
 * 文章路由
 *
 * 可见性规则（服务端强制，前端不可绕过）：
 * - 未登录 / 非 active 成员：只能读 status='published' AND visibility='public' AND deleted_at IS NULL
 * - active 成员：可读 status='published' AND deleted_at IS NULL（members 或 public）
 * - 作者本人：可读自己全部（含 draft / archived / 软删除），用于编辑与恢复
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { HttpError, requireMember, requirePermission, optionalAuth } from '../middleware/auth.ts';
import { internalImagePathSchema } from '../validation/imagePath.ts';

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  contentMarkdown: z.string().trim().min(1).max(200_000),
  excerpt: z.string().trim().max(500).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  tagIds: z.array(z.string().uuid()).max(10).optional(),
  coverImagePath: internalImagePathSchema,
});

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  contentMarkdown: z.string().trim().min(1).max(200_000).optional(),
  excerpt: z.string().trim().max(500).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  tagIds: z.array(z.string().uuid()).max(10).optional(),
  coverImagePath: internalImagePathSchema,
});

/** 生成 slug：小写、去标点、保证唯一后缀 */
const makeSlug = (title: string, id: string): string => {
  const base = title
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base ? `${base}-${id.slice(0, 8)}` : `post-${id.slice(0, 8)}`;
};

type Viewer = { profileId: string | null; isActiveMember: boolean };

export default async function postRoutes(app: FastifyInstance): Promise<void> {
  /** 列表 */
  app.get('/', { preHandler: optionalAuth }, async (request) => {
    const viewer: Viewer = {
      profileId: request.actor?.profileId ?? null,
      isActiveMember: request.actor?.membershipStatus === 'active',
    };
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(20), search: z.string().max(100).optional() })
      .safeParse(request.query);
    const { limit, search } = q.success ? q.data : { limit: 20, search: undefined };

    const params: unknown[] = [];
    let where: string;

    if (viewer.isActiveMember && viewer.profileId) {
      params.push(viewer.profileId);
      // 成员看：他人已发布 + 自己未删除的全部（含草稿/归档）
      // 注意：自己的软删除文章不进首页列表（属于回收站，应走恢复流程）
      where = `(p.deleted_at IS NULL AND p.status = 'published')
               OR (p.author_id = $${params.length} AND p.deleted_at IS NULL)`;
    } else if (viewer.profileId) {
      // 非 active 成员：只能看 public（当前 public 关闭 → 实际为空）
      params.push(viewer.profileId);
      where = `(p.deleted_at IS NULL AND p.status = 'published' AND p.visibility = 'public')
               OR (p.author_id = $${params.length} AND p.deleted_at IS NULL)`;
    } else {
      where = `p.deleted_at IS NULL AND p.status = 'published' AND p.visibility = 'public'`;
    }

    if (search) {
      params.push(`%${search}%`);
      where = `(${where}) AND (p.title ILIKE $${params.length} OR p.content_markdown ILIKE $${params.length})`;
    }
    params.push(limit);

    const result = await query(
      `SELECT p.id, p.title, p.slug, p.excerpt, p.status, p.visibility,
              p.cover_image_path,
              p.published_at, p.created_at, p.updated_at, p.category_id,
              p.author_id, pr.username AS author_username, pr.display_name AS author_display_name,
              c.name AS category_name
         FROM posts p
         JOIN profiles pr ON pr.id = p.author_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE ${where}
        ORDER BY COALESCE(p.published_at, p.created_at) DESC
        LIMIT $${params.length}`,
      params
    );

    return { items: result.rows };
  });

  /** 详情 */
  app.get('/:id', { preHandler: optionalAuth }, async (request) => {
    const { id } = request.params as { id: string };
    const viewer: Viewer = {
      profileId: request.actor?.profileId ?? null,
      isActiveMember: request.actor?.membershipStatus === 'active',
    };

    // 用 id::text 比较：避免 `id = $1 OR slug = $1` 使参数被推断为 text 后与 uuid 冲突
    const post = await queryOne<{
      id: string;
      author_id: string;
      status: string;
      visibility: string;
      deleted_at: Date | null;
    }>(`SELECT id, author_id, status, visibility, deleted_at FROM posts WHERE id::text = $1 OR slug = $1`, [id]);

    if (!post) throw new HttpError(404, 'not_found', '文章不存在');

    const isAuthor = viewer.profileId !== null && post.author_id === viewer.profileId;
    const visibleToMember =
      viewer.isActiveMember && post.deleted_at === null && post.status === 'published';
    const visibleToAnon =
      post.deleted_at === null && post.status === 'published' && post.visibility === 'public';

    if (!isAuthor && !visibleToMember && !visibleToAnon) {
      throw new HttpError(404, 'not_found', '文章不存在');
    }

    const detail = await queryOne(
      `SELECT p.*, pr.username AS author_username, pr.display_name AS author_display_name,
              c.name AS category_name,
              COALESCE((SELECT array_agg(t.name ORDER BY t.name)
                          FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                         WHERE pt.post_id = p.id), '{}') AS tag_names,
              COALESCE((SELECT array_agg(t.id::text ORDER BY t.name)
                          FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                         WHERE pt.post_id = p.id), '{}') AS tag_ids
         FROM posts p
         JOIN profiles pr ON pr.id = p.author_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.id = $1`,
      [post.id]
    );

    return { post: detail };
  });

  /** 创建草稿 */
  app.post('/', { preHandler: requirePermission('publish_posts') }, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    const { title, contentMarkdown, excerpt, categoryId, tagIds, coverImagePath } = parsed.data;
    const authorId = request.actor!.profileId!;

    const post = await withTransaction(async (client) => {
      const created = await client.query<{ id: string; slug: string }>(
        `INSERT INTO posts (author_id, title, slug, content_markdown, excerpt, category_id, cover_image_path, status)
         VALUES ($1, $2, gen_random_uuid()::text, $3, $4, $5, $6, 'draft')
         RETURNING id`,
        [authorId, title, contentMarkdown, excerpt ?? null, categoryId ?? null, coverImagePath ?? null]
      );
      const id = created.rows[0].id;
      const slug = makeSlug(title, id);
      await client.query(`UPDATE posts SET slug = $2 WHERE id = $1`, [id, slug]);

      if (tagIds?.length) {
        await client.query(
          `INSERT INTO post_tags (post_id, tag_id)
           SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
          [id, tagIds]
        );
      }
      // 初始修订快照
      await client.query(
        `INSERT INTO post_revisions (post_id, revision_no, title, content_markdown, excerpt, changed_by)
         VALUES ($1, 1, $2, $3, $4, $5)`,
        [id, title, contentMarkdown, excerpt ?? null, authorId]
      );

      return { id, slug };
    });

    return reply.status(201).send(post);
  });

  /** 更新（作者本人 + 必须持有 publish_posts） */
  app.patch('/:id', { preHandler: requirePermission('publish_posts') }, async (request) => {
    const { id } = request.params as { id: string };
    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const patch = parsed.data;
    const actorId = request.actor!.profileId!;

    const existing = await queryOne<{ author_id: string; title: string }>(
      `SELECT author_id, title FROM posts WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if (!existing) throw new HttpError(404, 'not_found', '文章不存在');
    if (existing.author_id !== actorId) throw new HttpError(403, 'forbidden', '只能编辑自己的文章');

    await withTransaction(async (client) => {
      const nextTitle = patch.title ?? existing.title;
      await client.query(
        `UPDATE posts
            SET title            = COALESCE($2, title),
                content_markdown = COALESCE($3, content_markdown),
                excerpt          = CASE WHEN $4::boolean THEN $5 ELSE excerpt END,
                category_id      = CASE WHEN $6::boolean THEN $7 ELSE category_id END,
                cover_image_path = CASE WHEN $9::boolean THEN $10 ELSE cover_image_path END,
                slug             = $8
          WHERE id = $1`,
        [
          id,
          patch.title ?? null,
          patch.contentMarkdown ?? null,
          patch.excerpt !== undefined,
          patch.excerpt ?? null,
          patch.categoryId !== undefined,
          patch.categoryId ?? null,
          makeSlug(nextTitle, id),
          patch.coverImagePath !== undefined,
          patch.coverImagePath ?? null,
        ]
      );

      if (patch.tagIds !== undefined) {
        await client.query(`DELETE FROM post_tags WHERE post_id = $1`, [id]);
        if (patch.tagIds.length) {
          await client.query(
            `INSERT INTO post_tags (post_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
            [id, patch.tagIds]
          );
        }
      }

      // 实质内容变更才写修订（最多保留 20 份）
      if (patch.title !== undefined || patch.contentMarkdown !== undefined) {
        const current = await client.query<{ title: string; content_markdown: string; excerpt: string | null }>(
          `SELECT title, content_markdown, excerpt FROM posts WHERE id = $1`,
          [id]
        );
        const row = current.rows[0];
        await client.query(
          `INSERT INTO post_revisions (post_id, revision_no, title, content_markdown, excerpt, changed_by)
           SELECT $1, COALESCE(MAX(revision_no), 0) + 1, $2, $3, $4, $5
             FROM post_revisions WHERE post_id = $1`,
          [id, row.title, row.content_markdown, row.excerpt, actorId]
        );
        await client.query(
          `DELETE FROM post_revisions
            WHERE post_id = $1
              AND id NOT IN (SELECT id FROM post_revisions WHERE post_id = $1 ORDER BY revision_no DESC LIMIT 20)`,
          [id]
        );
      }
    });

    return { ok: true };
  });

  /** 发布 */
  app.post('/:id/publish', { preHandler: requirePermission('publish_posts') }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;
    const result = await query(
      `UPDATE posts
          SET status = 'published',
              published_at = COALESCE(published_at, now())
        WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL AND status <> 'published'
        RETURNING id, published_at`,
      [id, actorId]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '文章不存在或已发布');
    return { ok: true, publishedAt: result.rows[0].published_at };
  });

  /** 归档 */
  app.post('/:id/archive', { preHandler: requirePermission('publish_posts') }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;
    const result = await query(
      `UPDATE posts SET status = 'archived'
        WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [id, actorId]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '文章不存在');
    return { ok: true };
  });

  /** 软删除（30 天恢复期） */
  app.delete('/:id', { preHandler: requireMember }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;
    const result = await query(
      `UPDATE posts SET deleted_at = now()
        WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [id, actorId]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '文章不存在');
    return { ok: true };
  });

  /** 恢复软删除 */
  app.post('/:id/restore', { preHandler: requireMember }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;
    const result = await query(
      `UPDATE posts SET deleted_at = NULL
        WHERE id = $1 AND author_id = $2 AND deleted_at IS NOT NULL
        RETURNING id`,
      [id, actorId]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '文章不存在或未被删除');
    return { ok: true };
  });
}
