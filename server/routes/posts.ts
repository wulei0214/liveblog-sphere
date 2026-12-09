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
  tagIds: z.array(z.string().uuid()).max(3, '标签最多 3 个').optional(),
  coverImagePath: internalImagePathSchema,
});

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  contentMarkdown: z.string().trim().min(1).max(200_000).optional(),
  excerpt: z.string().trim().max(500).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  tagIds: z.array(z.string().uuid()).max(3, '标签最多 3 个').optional(),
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
      .object({
        limit: z.coerce.number().int().min(1).max(50).default(24),
        /** 游标：上一页最后一条的「排序时间」，格式 ISO 字符串 */
        cursor: z.string().max(64).optional(),
        /** 搜索关键词（标题/摘要/正文） */
        search: z.string().trim().max(100).optional(),
        /** 分类过滤（前台已隐藏，参数保留供恢复） */
        categoryId: z.string().uuid().optional(),
        /** 标签过滤（2026-12-09 评审：标签取代分类成为唯一筛选维度） */
        tagId: z.string().uuid().optional(),
      })
      .safeParse(request.query);
    const { limit, cursor, search, categoryId, tagId } = q.success
      ? q.data
      : { limit: 24, cursor: undefined, search: undefined, categoryId: undefined, tagId: undefined };

    const params: unknown[] = [];
    let where: string;

    if (viewer.isActiveMember && viewer.profileId) {
      // 成员看：全部已发布文章（自己与他人的）
      // 自己的草稿 / 归档 / 软删除不进内容流，统一走「我的文章」页面
      where = `(p.deleted_at IS NULL AND p.status = 'published' AND p.hidden_at IS NULL)`;
    } else if (viewer.profileId) {
      // 非 active 成员：只能看 public（当前 public 关闭 → 实际为空）
      where = `(p.deleted_at IS NULL AND p.status = 'published' AND p.visibility = 'public' AND p.hidden_at IS NULL)`;
    } else {
      where = `(p.deleted_at IS NULL AND p.status = 'published' AND p.visibility = 'public' AND p.hidden_at IS NULL)`;
    }

    if (categoryId) {
      params.push(categoryId);
      where = `${where} AND p.category_id = $${params.length}`;
    }

    // 标签过滤：经 post_tags 关联表（不重复计数）
    if (tagId) {
      params.push(tagId);
      where = `${where} AND EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = p.id AND pt.tag_id = $${params.length})`;
    }

    // 服务端搜索：标题、摘要、正文（M1-07）
    if (search) {
      params.push(`%${search}%`);
      const n = params.length;
      where = `${where} AND (p.title ILIKE $${n} OR p.excerpt ILIKE $${n} OR p.content_markdown ILIKE $${n})`;
    }

    // 游标分页：排序键 = COALESCE(published_at, created_at)，严格小于游标
    const sortExpr = `COALESCE(p.published_at, p.created_at)`;
    if (cursor) {
      params.push(cursor);
      where = `${where} AND ${sortExpr} < $${params.length}::timestamptz`;
    }

    params.push(limit + 1); // 多取 1 条判断是否还有下一页

    const result = await query(
      `SELECT p.id, p.title, p.slug, p.excerpt, p.status, p.visibility,
              p.cover_image_path,
              p.published_at, p.created_at, p.updated_at, p.category_id,
              p.author_id, pr.username AS author_username, pr.display_name AS author_display_name,
              c.name AS category_name,
              ${sortExpr} AS sort_key
         FROM posts p
         JOIN profiles pr ON pr.id = p.author_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE ${where}
        ORDER BY ${sortExpr} DESC
        LIMIT $${params.length}`,
      params
    );

    const rows = result.rows;
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (items[items.length - 1] as { sort_key: string }).sort_key : null;

    return { items, nextCursor, hasMore };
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
      hidden_at: Date | null;
      hidden_reason: string | null;
      title: string;
    }>(`SELECT id, author_id, status, visibility, deleted_at, hidden_at, hidden_reason, title FROM posts WHERE id::text = $1 OR slug = $1`, [id]);

    if (!post) throw new HttpError(404, 'not_found', '文章不存在');

    const isAuthor = viewer.profileId !== null && post.author_id === viewer.profileId;
    const isHidden = post.hidden_at !== null;
    const visibleToMember =
      viewer.isActiveMember && post.deleted_at === null && post.status === 'published' && !isHidden;
    const visibleToAnon =
      post.deleted_at === null && post.status === 'published' && post.visibility === 'public' && !isHidden;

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
