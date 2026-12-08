/**
 * LiveBlog Sphere 后端服务入口（Fastify）
 *
 * 启动：npm run server:dev（开发） / npm run server:start（生产）
 * 生产由 systemd 托管，nginx 反代 /api → 127.0.0.1:3000
 */
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { env } from './env.ts';
import { ping, closePool } from './db.ts';
import { HttpError } from './middleware/auth.ts';
import { registerRateLimit } from './middleware/rateLimit.ts';
import { registerAuthGuard } from './middleware/authGuard.ts';

import authRoutes from './routes/auth.ts';
import invitationRoutes from './routes/invitations.ts';
import postRoutes from './routes/posts.ts';
import commentRoutes from './routes/comments.ts';
import memberRoutes from './routes/members.ts';
import uploadRoutes from './routes/uploads.ts';
import favoriteRoutes from './routes/favorites.ts';
import myPostRoutes from './routes/myPosts.ts';
import taxonomyRoutes from './routes/taxonomy.ts';
import reportRoutes from './routes/moderation.ts';
import notificationRoutes from './routes/notifications.ts';
import appealRoutes from './routes/appeals.ts';
import passwordResetRoutes from './routes/passwordReset.ts';
import accountDeletionRoutes from './routes/accountDeletion.ts';
import { processDueDeletions } from './routes/accountDeletion.ts';

const app = Fastify({
  logger: {
    level: env.nodeEnv === 'production' ? 'info' : 'debug',
    // 不记录 cookie / authorization，避免会话泄露到日志
    redact: ['req.headers.cookie', 'req.headers.authorization'],
  },
  trustProxy: env.trustProxy,
  bodyLimit: 1 * 1024 * 1024, // JSON 1 MB（上传走 multipart 单独限制）
});

await app.register(cookie, { secret: env.sessionSecret });
await app.register(multipart, {
  limits: { fileSize: env.maxUploadBytes, files: 1 },
});

// M0-04：授权默认拒绝（先执行：未认证请求直接 401，不消耗限流额度）
registerAuthGuard(app);

// M0-01：限流（在守卫之后，保证计数的是已认证/公开路径的真实请求）
// 权衡：未认证请求不进入限流桶，避免攻击者用他人 IP 消耗配额；
//      代价是匿名 401 请求不受频率限制，但其成本仅为一次会话查询。
registerRateLimit(app);

// 统一错误响应：不把内部堆栈暴露给客户端
app.setErrorHandler((error, request, reply) => {
  if (error instanceof HttpError) {
    return reply.status(error.statusCode).send({ error: error.code, message: error.message });
  }
  // 数据库约束错误：转换为可读的 4xx
  const pgCode = (error as { code?: string }).code;
  if (pgCode === '23505') return reply.status(409).send({ error: 'conflict', message: '数据已存在' });
  if (pgCode === '23503') return reply.status(409).send({ error: 'conflict', message: '关联数据不存在或被引用' });
  if (pgCode === '23514') return reply.status(400).send({ error: 'validation', message: '数据不满足约束' });
  if (pgCode === 'P0001') return reply.status(400).send({ error: 'validation', message: (error as Error).message });
  // 非法 UUID / 类型不匹配：客户端参数问题，不应是 500
  if (pgCode === '22P02' || pgCode === '42883') {
    return reply.status(400).send({ error: 'invalid_argument', message: '请求参数格式不正确' });
  }

  request.log.error({ err: error }, '未处理的服务端错误');
  return reply.status(500).send({ error: 'internal', message: '服务器内部错误' });
});

app.get('/api/health', async () => {
  const dbOk = await ping();
  return { ok: dbOk, db: dbOk ? 'up' : 'down', time: new Date().toISOString() };
});

await app.register(authRoutes, { prefix: '/api/auth' });
await app.register(invitationRoutes, { prefix: '/api/invitations' });
await app.register(postRoutes, { prefix: '/api/posts' });
await app.register(commentRoutes, { prefix: '/api' });
await app.register(memberRoutes, { prefix: '/api/members' });
await app.register(uploadRoutes, { prefix: '/api/uploads' });
await app.register(favoriteRoutes, { prefix: '/api/favorites' });
await app.register(myPostRoutes, { prefix: '/api/my-posts' });
await app.register(taxonomyRoutes, { prefix: '/api/taxonomy' });
await app.register(reportRoutes, { prefix: '/api/reports' });
await app.register(notificationRoutes, { prefix: '/api/notifications' });
await app.register(appealRoutes, { prefix: '/api/appeals' });
await app.register(passwordResetRoutes, { prefix: '/api/password-resets' });
await app.register(accountDeletionRoutes, { prefix: '/api/me/deletion' });

// 开发模式下由后端托管前端静态文件；生产由 nginx 托管
const webRoot = resolve(process.cwd(), env.webRoot);
if (existsSync(webRoot)) {
  await app.register(fastifyStatic, { root: webRoot, prefix: '/' });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.status(404).send({ error: 'not_found', message: '接口不存在' });
    }
    // SPA fallback
    return reply.sendFile('index.html');
  });
}

// M0-05：会话清理（启动时一次 + 每日一次）
const purgSessions = async () => {
  try {
    const { purgeExpiredSessions } = await import('./auth/session.ts');
    const purged = await purgeExpiredSessions();
    if (purged > 0) app.log.info(`purged ${purged} expired sessions`);
  } catch (error) {
    app.log.error({ err: error }, '会话清理失败');
  }
};
void purgSessions();
const purgTimer = setInterval(() => void purgSessions(), 24 * 60 * 60_000);
purgTimer.unref();

// V0.7 批次 B：到期注销执行（启动补跑一次 + 每日一次）
const runDeletions = async () => {
  try {
    const processed = await processDueDeletions();
    if (processed > 0) app.log.info(`executed ${processed} account deletions`);
  } catch (error) {
    app.log.error({ err: error }, '到期注销执行失败');
  }
};
void runDeletions();
const deletionsTimer = setInterval(() => void runDeletions(), 24 * 60 * 60_000);
deletionsTimer.unref();

const shutdown = async (signal: string) => {
  app.log.info(`收到 ${signal}，正在关闭...`);
  await app.close();
  await closePool();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: env.port, host: env.host });
  app.log.info(`LiveBlog API 已启动: http://${env.host}:${env.port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
