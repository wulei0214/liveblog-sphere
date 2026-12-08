/**
 * 限流中间件（M0-01）
 *
 * 在 Fastify onRequest 钩子里执行：
 * 1. 取请求方法与路径
 * 2. 查规则（精确 → 通配 → 全局兜底）
 * 3. 按 IP 或账号计数
 * 4. 超限返回 429（与现有 ApiError 体格式一致）
 *
 * 说明：单进程内存桶，单机部署足够；多实例需换 Redis（当前不做）。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getRuleFor, type RateLimitRule } from '../rateLimitRules.ts';
import { SESSION_COOKIE, resolveSession } from '../auth/session.ts';

interface Bucket {
  count: number;
  resetAt: number;
}

const store = new Map<string, Bucket>();

/** 定期清理过期桶，避免内存无限增长 */
const purgeTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of store) {
    if (bucket.resetAt <= now) store.delete(key);
  }
}, 5 * 60_000);
purgeTimer.unref();

/** 把路径规整为规则匹配用的模式（剥离查询串） */
const normalizePath = (url: string): string => url.split('?')[0];

/** 解析计数键：ip 维度直接用 IP；account 维度用会话账号，未登录退化为 IP */
const resolveKey = async (request: FastifyRequest, rule: RateLimitRule): Promise<string> => {
  if (rule.dimension === 'ip') return `ip:${request.ip}`;

  const token = request.cookies?.[SESSION_COOKIE];
  if (token) {
    const actor = await resolveSession(token);
    if (actor) return `acc:${actor.accountId}`;
  }
  return `ip:${request.ip}`;
};

/** 用「方法 + 规则模式」做桶前缀，使不同路由互不干扰 */
const resolveBucketPrefix = (method: string, path: string): string => {
  for (const pattern of [
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/me/password',
    '/api/invitations/verify',
    '/api/posts',
    '/api/uploads',
  ]) {
    if (path === pattern || path.startsWith(`${pattern}/`)) {
      return `${method}:${pattern}`;
    }
  }
  return `${method}:global`;
};

export const registerRateLimit = (app: FastifyInstance): void => {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    // 非 API（静态文件、SPA）不限流
    if (!request.url.startsWith('/api/')) return;

    const path = normalizePath(request.url);
    const rule = getRuleFor(request.method, path);
    if (rule.limit === 0) return; // 豁免

    const key = `${resolveBucketPrefix(request.method, path)}:${await resolveKey(request, rule)}`;
    const now = Date.now();

    let bucket = store.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + rule.windowMillis };
      store.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > rule.limit) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      void reply.header('Retry-After', String(retryAfter));
      return reply.status(429).send({
        error: 'rate_limited',
        message: `操作过于频繁，请 ${retryAfter} 秒后重试`,
      });
    }
  });
};