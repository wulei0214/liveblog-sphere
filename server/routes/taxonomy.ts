/**
 * 分类与标签管理（M1-03）
 *
 * 读取公开（已由 members/taxonomy 提供），此处提供管理员写入。
 * 依据 PRD：taxonomy 受控预置，普通成员只读/关联现有项。
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne } from '../db.ts';
import { HttpError, requirePermission } from '../middleware/auth.ts';

const createSchema = z.object({
  name: z.string().trim().min(1).max(40),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9-]+$/, 'slug 只能包含小写字母、数字、连字符'),
  description: z.string().trim().max(200).optional(),
});

const renameSchema = z.object({
  name: z.string().trim().min(1).max(40),
});

export default async function taxonomyRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: requirePermission('manage_members') };

  /* ------------------------- 分类 ------------------------- */

  app.post('/categories', guard, async (request, reply) => {
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    const { name, slug, description } = parsed.data;

    const exists = await queryOne<{ id: string }>(`SELECT id FROM categories WHERE slug = $1`, [slug]);
    if (exists) throw new HttpError(409, 'conflict', '该 slug 已存在');

    const created = await queryOne<{ id: string }>(
      `INSERT INTO categories (name, slug, description) VALUES ($1, $2, $3) RETURNING id`,
      [name, slug, description ?? null]
    );
    return reply.status(201).send({ id: created!.id });
  });

  app.patch('/categories/:id', guard, async (request) => {
    const { id } = request.params as { id: string };
    const parsed = renameSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '名称不合法');

    const result = await query(
      `UPDATE categories SET name = $2 WHERE id = $1 RETURNING id`,
      [id, parsed.data.name]
    );
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '分类不存在');
    return { ok: true };
  });

  app.delete('/categories/:id', guard, async (request) => {
    const { id } = request.params as { id: string };
    // 有文章引用时拒绝删除（避免文章分类静默丢失）
    const used = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM posts WHERE category_id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if ((used?.n ?? 0) > 0) {
      throw new HttpError(409, 'conflict', `该分类下还有 ${used!.n} 篇文章，无法删除`);
    }
    const result = await query(`DELETE FROM categories WHERE id = $1 RETURNING id`, [id]);
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '分类不存在');
    return { ok: true };
  });

  /* ------------------------- 标签 ------------------------- */

  app.post('/tags', guard, async (request, reply) => {
    const parsed = createSchema.omit({ description: true }).safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', parsed.error.issues[0]?.message ?? '参数不合法');
    const { name, slug } = parsed.data;

    const exists = await queryOne<{ id: string }>(`SELECT id FROM tags WHERE slug = $1`, [slug]);
    if (exists) throw new HttpError(409, 'conflict', '该 slug 已存在');

    const created = await queryOne<{ id: string }>(
      `INSERT INTO tags (name, slug) VALUES ($1, $2) RETURNING id`,
      [name, slug]
    );
    return reply.status(201).send({ id: created!.id });
  });

  app.patch('/tags/:id', guard, async (request) => {
    const { id } = request.params as { id: string };
    const parsed = renameSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '名称不合法');

    const result = await query(`UPDATE tags SET name = $2 WHERE id = $1 RETURNING id`, [
      id,
      parsed.data.name,
    ]);
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '标签不存在');
    return { ok: true };
  });

  app.delete('/tags/:id', guard, async (request) => {
    const { id } = request.params as { id: string };
    const result = await query(`DELETE FROM tags WHERE id = $1 RETURNING id`, [id]);
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '标签不存在');
    return { ok: true };
  });
}