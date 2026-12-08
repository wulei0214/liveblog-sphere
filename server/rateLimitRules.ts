/**
 * 限流规则目录（M0-01）
 *
 * 依据：docs/DEVELOPMENT-PLAN-V0.3.md §3.2、ADR-T14
 */

export interface RateLimitRule {
  limit: number;
  windowMillis: number;
  dimension: 'ip' | 'account';
  note: string;
}

export const GLOBAL_RATE_LIMIT: RateLimitRule = {
  limit: 100,
  windowMillis: 60_000,
  dimension: 'ip',
  note: '全局默认：任何 IP 每分钟最多 100 次',
};

export const ROUTE_RATE_LIMITS: Record<string, RateLimitRule> = {
  'POST /api/auth/login': {
    limit: 5,
    windowMillis: 60_000,
    dimension: 'ip',
    note: '登录：每分钟最多 5 次',
  },
  'POST /api/auth/register': {
    limit: 3,
    windowMillis: 60 * 60_000,
    dimension: 'ip',
    note: '注册：每小时最多 3 次',
  },
  'POST /api/auth/me/password': {
    limit: 5,
    windowMillis: 15 * 60_000,
    dimension: 'account',
    note: '改密码：每 15 分钟最多 5 次',
  },
  'POST /api/invitations/verify': {
    limit: 10,
    windowMillis: 15 * 60_000,
    dimension: 'ip',
    note: '邀请码校验：每 15 分钟最多 10 次',
  },
  'POST /api/posts': {
    limit: 10,
    windowMillis: 24 * 60 * 60_000,
    dimension: 'account',
    note: '发布文章：每人每天最多 10 篇',
  },
  'POST /api/posts/*/comments': {
    limit: 5,
    windowMillis: 60_000,
    dimension: 'account',
    note: '评论：每分钟最多 5 条',
  },
  'POST /api/uploads': {
    limit: 20,
    windowMillis: 60 * 60_000,
    dimension: 'account',
    note: '上传：每小时最多 20 次',
  },
  'POST /api/password-resets/reset': {
    limit: 5,
    windowMillis: 15 * 60_000,
    dimension: 'ip',
    note: '重置密码：每 15 分钟最多 5 次，防穷举重置码',
  },
  'POST /api/password-resets/reset-code': {
    limit: 10,
    windowMillis: 15 * 60_000,
    dimension: 'account',
    note: '生成重置码：每 15 分钟最多 10 次，防管理员误操作刷码',
  },
  'POST /api/me/deletion': {
    limit: 10,
    windowMillis: 60 * 60_000,
    dimension: 'account',
    note: '申请注销：每小时最多 10 次（正常用户极少触发，防脚本滥用）',
  },
  'POST /api/me/deletion/cancel': {
    limit: 10,
    windowMillis: 60 * 60_000,
    dimension: 'account',
    note: '撤销注销：每小时最多 10 次',
  },
  'POST /api/reports': {
    limit: 5,
    windowMillis: 60_000,
    dimension: 'account',
    note: '举报：每分钟最多 5 条，防灌水举报',
  },
};

export const RATE_LIMIT_EXEMPT = new Set<string>(['GET /api/health']);

/** 精确 → 通配 → 全局兑底 */
export const getRuleFor = (method: string, path: string): RateLimitRule => {
  const key = `${method.toUpperCase()} ${path}`;
  if (RATE_LIMIT_EXEMPT.has(key)) return { ...GLOBAL_RATE_LIMIT, limit: 0, note: '健康检查豁免' };
  if (ROUTE_RATE_LIMITS[key]) return ROUTE_RATE_LIMITS[key];

  for (const [pattern, rule] of Object.entries(ROUTE_RATE_LIMITS)) {
    if (pattern.includes('*')) {
      const regex = new RegExp('^' + pattern.replace(/\*/g, '[^/]+') + '$');
      if (regex.test(key)) return rule;
    }
  }
  return GLOBAL_RATE_LIMIT;
};