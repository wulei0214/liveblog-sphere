/**
 * 服务端环境配置（启动时校验，缺项直接退出）
 *
 * 不在仓库中保存任何真实值；生产用 systemd EnvironmentFile 注入。
 */
import 'dotenv/config';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    console.error(`[env] 缺少必需环境变量：${name}`);
    process.exit(1);
  }
  return value.trim();
};

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '127.0.0.1',

  /** postgresql://user:pass@127.0.0.1:5432/liveblog */
  databaseUrl: required('DATABASE_URL'),

  /** 会话 cookie 签名密钥（32+ 字节随机值） */
  sessionSecret: required('SESSION_SECRET'),

  /** 会话有效期（天） */
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 30),

  /** 前端静态目录（生产由 nginx 托管，此处仅本地开发用） */
  webRoot: process.env.WEB_ROOT ?? 'dist',

  /** 上传目录 */
  uploadDir: process.env.UPLOAD_DIR ?? 'uploads',

  /** 单文件上限（字节），默认 10 MB */
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024),

  /** 是否信任反向代理的 X-Forwarded-*（部署在 nginx 后面时 true） */
  trustProxy: process.env.TRUST_PROXY === 'true',

  /**
   * 会话 cookie 是否要求 HTTPS。
   * 生产已启用 HTTPS，必须为 true；仅当纯 HTTP 调试时才设为 false。
   */
  cookieSecure: process.env.COOKIE_SECURE !== 'false',
} as const;

if (env.sessionSecret.length < 32) {
  console.error('[env] SESSION_SECRET 长度必须 ≥ 32 字符');
  process.exit(1);
}
