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

import authRoutes from './routes/auth.ts';
import invitationRoutes from './routes/invitations.ts';
import postRoutes from './routes/posts.ts';
import commentRoutes from './routes/comments.ts';
import memberRoutes from './routes/members.ts';
import uploadRoutes from './routes/uploads.ts';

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
