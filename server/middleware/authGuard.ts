/**
 * 授权默认拒绝钩子（M0-04）
 *
 * 依据：SEC-04
 *
 * 行为：
 * - 所有 /api/* 请求默认要求已登录
 * - 只有 PUBLIC_ROUTES 白名单里的「方法 + 路径」允许匿名
 * - 已登录请求直接放行（具体权限由各路由的 requirePermission 再判）
 *
 * 为什么用 onRequest 而非 preHandler：
 * onRequest 早于路由匹配，能覆盖「未来新增但忘记挂中间件」的路由。
 *
 * ⚠️ 必须在路由注册之前注册本钩子。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, resolveSession } from '../auth/session.ts';
import { isPublicRoute } from './publicRoutes.ts';

export const registerAuthGuard = (app: FastifyInstance): void => {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    // 只保护 API；静态文件与 SPA 放行
    if (!request.url.startsWith('/api/')) return;

    const path = request.url.split('?')[0];

    // 公开路由：不要求会话，但若带了有效会话则顺手挂上身份
    // （让「已登录用户」在公开接口里也能拿到差异化结果）
    if (isPublicRoute(request.method, path)) {
      const token = request.cookies?.[SESSION_COOKIE];
      if (token) {
        const actor = await resolveSession(token);
        if (actor) request.actor = actor;
      }
      return;
    }

    // 默认拒绝：必须有有效会话
    const token = request.cookies?.[SESSION_COOKIE];
    const actor = token ? await resolveSession(token) : null;
    if (!actor) {
      return reply.status(401).send({ error: 'unauthenticated', message: '请先登录' });
    }
    request.actor = actor;
  });
};