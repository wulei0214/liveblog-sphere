/**
 * 公开路由白名单（M0-04）
 *
 * 依据：SEC-04「授权只在应用层，没有默认拒绝机制」
 *
 * 原则：**默认全部需要登录**，只有显式列入本表的路径才允许匿名访问。
 * 新增公开路由必须改本文件——这是唯一开关点，便于审查。
 *
 * ⚠️ 精确匹配（含方法），不接受前缀通配，避免意外放开。
 */

export interface PublicRoute {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** 精确路径或用 :param 表示占位段 */
  pattern: string;
  /** 为什么允许匿名（审查用） */
  reason: string;
}

export const PUBLIC_ROUTES: PublicRoute[] = [
  { method: 'GET', pattern: '/api/health', reason: '健康检查，监控用' },
  { method: 'POST', pattern: '/api/auth/login', reason: '登录本身无需登录' },
  { method: 'POST', pattern: '/api/auth/register', reason: '注册本身就是建立身份' },
  { method: 'POST', pattern: '/api/auth/logout', reason: '无会话时登出应幂等成功' },
  { method: 'POST', pattern: '/api/password-resets/reset', reason: '忘记密码重置：凭一次性重置码 + 邮箱设新密码，无需会话' },
  { method: 'GET', pattern: '/api/posts', reason: '文章列表，内部按会话差异化' },
  { method: 'GET', pattern: '/api/posts/:id', reason: '文章详情，内部按会话判定可见性' },
  {
    method: 'GET',
    pattern: '/api/posts/:postId/comments',
    reason: '评论列表，跟随文章可见性',
  },
  { method: 'POST', pattern: '/api/invitations/verify', reason: '注册页预检查邀请码' },
  { method: 'GET', pattern: '/api/members/taxonomy', reason: '分类与标签，公开只读' },
];

/** 把 pattern 转正则（:param 匹配单段） */
const toRegex = (pattern: string): RegExp => {
  const escaped = pattern
    .split('/')
    .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${escaped}$`);
};

const compiled = PUBLIC_ROUTES.map((route) => ({
  method: route.method,
  regex: toRegex(route.pattern),
  reason: route.reason,
}));

/** 判定是否公开（方法 + 路径精确匹配） */
export const isPublicRoute = (method: string, path: string): boolean => {
  const upper = method.toUpperCase();
  return compiled.some((route) => route.method === upper && route.regex.test(path));
};