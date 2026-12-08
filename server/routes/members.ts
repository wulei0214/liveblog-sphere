/**
 * 成员与权限管理路由（仅 manage_members）
 *
 * 规则（沿用已确认的权限模型）：
 * - 三项能力独立授予，manage_members 不自动带来 publish_posts / moderate_content
 * - 每次变更写审计事件，事件只追加
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { query, queryOne, withTransaction } from '../db.ts';
import { HttpError, requireMember, requirePermission } from '../middleware/auth.ts';

const statusSchema = z.object({
  status: z.enum(['active', 'suspended', 'removed']),
  reason: z.string().trim().max(200).optional(),
});

const grantSchema = z.object({
  code: z.enum(['publish_posts', 'manage_members', 'moderate_content']),
  reason: z.string().trim().max(200).optional(),
});

export default async function memberRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: requirePermission('manage_members') };

  /** 成员列表（含状态与权限） */
  /** 单个成员公开资料（M1-02：只返回白名单字段） */
  app.get('/:id', { preHandler: requireMember }, async (request) => {
    const { id } = request.params as { id: string };
    const schema = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!schema.test(id)) throw new HttpError(400, 'invalid_argument', '成员 ID 格式不正确');

    // 只返回公开字段：username / display_name / avatar_url / bio / created_at
    // 不返回 join_method、status 等内部字段
    const member = await queryOne(
      `SELECT p.id, p.username, p.display_name, p.avatar_url, p.bio, p.created_at,
              m.joined_at
         FROM profiles p
         LEFT JOIN memberships m ON m.user_id = p.id AND m.status = 'active'
        WHERE p.id = $1`,
      [id]
    );
    if (!member) throw new HttpError(404, 'not_found', '成员不存在');
    return { member };
  });

  /** 成员列表（全部资料，仅 manage_members） */
  app.get('/', guard, async () => {
    const result = await query(
      `SELECT p.id, p.username, p.display_name, p.avatar_url, p.bio, p.created_at,
              m.status, m.join_method, m.joined_at,
              COALESCE((
                SELECT jsonb_agg(mp.permission_code ORDER BY mp.permission_code)
                  FROM member_permissions mp
                 WHERE mp.user_id = p.id AND mp.is_active AND mp.revoked_at IS NULL
              ), '[]'::jsonb) AS permissions
         FROM profiles p
         LEFT JOIN memberships m ON m.user_id = p.id
        ORDER BY p.created_at ASC`
    );
    return { items: result.rows };
  });

  /** 变更成员状态 */
  app.patch('/:id/status', guard, async (request) => {
    const { id } = request.params as { id: string };
    const parsed = statusSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { status, reason } = parsed.data;
    const actorId = request.actor!.profileId!;

    if (id === actorId) throw new HttpError(400, 'self_change', '不能修改自己的成员状态');

    await withTransaction(async (client) => {
      const current = await client.query<{ status: string }>(
        `SELECT status FROM memberships WHERE user_id = $1 FOR UPDATE`,
        [id]
      );
      if (!current.rowCount) throw new HttpError(404, 'not_found', '成员不存在');
      const fromStatus = current.rows[0].status;
      if (fromStatus === status) return;

      await client.query(`UPDATE memberships SET status = $2 WHERE user_id = $1`, [id, status]);
      await client.query(
        `INSERT INTO membership_events (user_id, actor_profile_id, from_status, to_status, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, actorId, fromStatus, status, reason ?? null]
      );
    });

    return { ok: true };
  });

  /** 授予权限 */
  app.post('/:id/permissions', guard, async (request) => {
    const { id } = request.params as { id: string };
    const parsed = grantSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'validation', '参数不合法');
    const { code, reason } = parsed.data;
    const actorId = request.actor!.profileId!;

    await withTransaction(async (client) => {
      const exists = await client.query<{ id: string; is_active: boolean }>(
        `SELECT id, is_active FROM member_permissions WHERE user_id = $1 AND permission_code = $2 FOR UPDATE`,
        [id, code]
      );

      if (exists.rowCount && exists.rows[0].is_active) {
        return; // 已激活，幂等
      }

      if (exists.rowCount) {
        // 重新激活并清除撤销痕迹
        await client.query(
          `UPDATE member_permissions
              SET is_active = true, revoked_by = NULL, revoked_at = NULL, revoke_reason = NULL,
                  granted_by = $2, granted_at = now(), grant_source = 'admin_grant'
            WHERE id = $1`,
          [exists.rows[0].id, actorId]
        );
      } else {
        await client.query(
          `INSERT INTO member_permissions (user_id, permission_code, grant_source, granted_by)
           VALUES ($1, $2, 'admin_grant', $3)`,
          [id, code, actorId]
        );
      }

      await client.query(
        `INSERT INTO member_permission_events
           (user_id, actor_profile_id, permission_code, action, grant_source, reason)
         VALUES ($1, $2, $3, 'granted', 'admin_grant', $4)`,
        [id, actorId, code, reason ?? null]
      );
    });

    return { ok: true };
  });

  /** 撤销权限 */
  app.delete('/:id/permissions/:code', guard, async (request) => {
    const { id, code } = request.params as { id: string; code: string };
    const actorId = request.actor!.profileId!;

    if (!['publish_posts', 'manage_members', 'moderate_content'].includes(code)) {
      throw new HttpError(400, 'validation', '未知权限代码');
    }

    await withTransaction(async (client) => {
      const current = await client.query<{ id: string; is_active: boolean }>(
        `SELECT id, is_active FROM member_permissions WHERE user_id = $1 AND permission_code = $2 FOR UPDATE`,
        [id, code]
      );
      if (!current.rowCount || !current.rows[0].is_active) {
        throw new HttpError(404, 'not_found', '该权限当前未被授予');
      }

      await client.query(
        `UPDATE member_permissions
            SET is_active = false, revoked_by = $2, revoked_at = now()
          WHERE id = $1`,
        [current.rows[0].id, actorId]
      );
      await client.query(
        `INSERT INTO member_permission_events
           (user_id, actor_profile_id, permission_code, action, reason)
         VALUES ($1, $2, $3, 'revoked', '管理员撤销')`,
        [id, actorId, code]
      );
    });

    return { ok: true };
  });

  /** 分类与标签（只读，前端筛选用） */
  app.get('/taxonomy', async () => {
    const categories = await query(`SELECT id, name, slug FROM categories ORDER BY name`);
    const tags = await query(`SELECT id, name, slug FROM tags ORDER BY name`);
    return { categories: categories.rows, tags: tags.rows };
  });
}
