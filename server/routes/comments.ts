/**
 * 评论路由（挂在 /api 前缀）
 *
 * 规则：仅 active 成员可评论；最多一级回复（数据库触发器强制）；
 * 作者身份由会话决定，绝不接受请求体传入的 author_id。
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne } from '../db.ts';
import { HttpError, optionalAuth, requireMember } from '../middleware/auth.ts';

const createSchema = z.object({
  content: z.string().trim().min(10, '评论至少 10 个字').max(4000),
  parentId: z.string().uuid().nullable().optional(),
});

export default async function commentRoutes(app: FastifyInstance): Promise<void> {
  /** 读取某文章评论（跟随文章可见性） */
  app.get('/posts/:postId/comments', { preHandler: optionalAuth }, async (request) => {
    const { postId } = request.params as { postId: string };
    const actor = request.actor;
    const isActiveMember = actor?.membershipStatus === 'active';

    const post = await queryOne<{ id: string; author_id: string; status: string; visibility: string; deleted_at: Date | null }>(
      `SELECT id, author_id, status, visibility, deleted_at FROM posts WHERE id = $1`,
      [postId]
    );
    if (!post) throw new HttpError(404, 'not_found', '文章不存在');

    const isAuthor = actor?.profileId === post.author_id;
    const visibleToMember = isActiveMember && post.deleted_at === null && post.status === 'published';
    const visibleToAnon = post.deleted_at === null && post.status === 'published' && post.visibility === 'public';
    if (!isAuthor && !visibleToMember && !visibleToAnon) {
      throw new HttpError(404, 'not_found', '文章不存在');
    }

    const result = await query(
      `SELECT c.id, c.post_id, c.parent_id, c.content, c.created_at, c.deleted_at,
              c.author_id, p.username AS author_username, p.display_name AS author_display_name
         FROM comments c
         JOIN profiles p ON p.id = c.author_id
        WHERE c.post_id = $1 AND c.deleted_at IS NULL
        ORDER BY c.created_at ASC`,
      [post.id]
    );
    return { items: result.rows };
  });

  /** 发表评论 */
  app.post('/posts/:postId/comments', { preHandler: requireMember }, async (request, reply) => {
    const { postId } = request.params as { postId: string };
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? '评论内容不合法';
      throw new HttpError(400, 'validation', msg === '评论至少 10 个字' ? msg : '评论内容不合法');
    }
    const { content, parentId } = parsed.data;
    const authorId = request.actor!.profileId!;

    const post = await queryOne<{ id: string; status: string; deleted_at: Date | null }>(
      `SELECT id, status, deleted_at FROM posts WHERE id = $1`,
      [postId]
    );
    if (!post || post.deleted_at !== null || post.status !== 'published') {
      throw new HttpError(404, 'not_found', '文章不存在或未发布');
    }

    if (parentId) {
      const parent = await queryOne<{ id: string; post_id: string; parent_id: string | null }>(
        `SELECT id, post_id, parent_id FROM comments WHERE id = $1 AND deleted_at IS NULL`,
        [parentId]
      );
      if (!parent) throw new HttpError(400, 'validation', '父评论不存在');
      if (parent.post_id !== post.id) throw new HttpError(400, 'validation', '父评论不属于该文章');
      if (parent.parent_id !== null) throw new HttpError(400, 'validation', '评论最多一级回复');
    }

    const created = await queryOne<{ id: string; created_at: Date }>(
      `INSERT INTO comments (post_id, author_id, parent_id, content)
       VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
      [post.id, authorId, parentId ?? null, content]
    );

    return reply.status(201).send({ id: created!.id, createdAt: created!.created_at });
  });

  /** 删除评论（本人或内容治理权限） */
  /** 编辑评论（S-02）：仅作者本人，发表后 15 分钟内；数据库触发器强制窗口与作者 */
  app.patch('/comments/:id', { preHandler: requireMember }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;

    const schema = z.object({
      content: z.string().trim().min(10, '评论至少 10 个字').max(4000),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '评论不合法');

    const comment = await queryOne<{ author_id: string; deleted_at: Date | null; created_at: Date }>(
      `SELECT author_id, deleted_at, created_at FROM comments WHERE id = $1`,
      [id]
    );
    if (!comment || comment.deleted_at) throw new HttpError(404, 'not_found', '评论不存在');
    if (comment.author_id !== actorId) throw new HttpError(403, 'forbidden', '只能编辑自己的评论');

    const withinWindow = Date.now() - new Date(comment.created_at).getTime() <= 15 * 60_000;
    if (!withinWindow) throw new HttpError(400, 'edit_window_expired', '评论发表超过 15 分钟，不能编辑');

    try {
      const updated = await queryOne<{ id: string; edited_at: Date | null }>(
        `UPDATE comments SET content = $2 WHERE id = $1 RETURNING id, edited_at`,
        [id, parsed.data.content]
      );
      return { ok: true, editedAt: updated?.edited_at };
    } catch (error) {
      const message = (error as Error).message;
      if (message.includes('15 minutes')) throw new HttpError(400, 'edit_window_expired', '评论发表超过 15 分钟，不能编辑');
      throw error;
    }
  });

  /** 删除评论（仅作者本人，或内容治理） */
  app.delete('/comments/:id', { preHandler: requireMember }, async (request) => {
    const { id } = request.params as { id: string };
    const actorId = request.actor!.profileId!;

    const row = await queryOne<{ author_id: string }>(
      `SELECT author_id FROM comments WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if (!row) throw new HttpError(404, 'not_found', '评论不存在');

    if (row.author_id !== actorId) {
      const canModerate = await queryOne<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM member_permissions
            WHERE user_id = $1 AND permission_code = 'moderate_content'
              AND is_active AND revoked_at IS NULL) AS ok`,
        [actorId]
      );
      if (!canModerate?.ok) throw new HttpError(403, 'forbidden', '无权删除他人评论');
    }

    await query(`UPDATE comments SET deleted_at = now() WHERE id = $1`, [id]);
    return { ok: true };
  });
}
