/**
 * 会话管理：httpOnly cookie + sessions 表
 *
 * - Cookie 中只放 32 字节随机 token 的 hex（64 字符）
 * - 数据库只存 SHA-256(token)，库泄露也无法冒用会话
 * - 会话可撤销（删行即失效），支持查询活跃设备
 */
import { createHash, randomBytes } from 'node:crypto';
import { query, queryOne } from '../db.ts';
import { env } from '../env.ts';

export const SESSION_COOKIE = 'lb_session';

export interface SessionActor {
  accountId: string;
  profileId: string | null;
  username: string | null;
  displayName: string | null;
  membershipStatus: 'active' | 'suspended' | 'removed' | null;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** 创建会话，返回明文 token（仅此一次可见） */
export const createSession = async (
  accountId: string,
  userAgent: string | null,
  ip: string | null
): Promise<{ token: string; expiresAt: Date }> => {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + env.sessionTtlDays * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO sessions (token_hash, account_id, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5)`,
    [sha256(token), accountId, expiresAt, userAgent, ip]
  );

  return { token, expiresAt };
};

/** 校验 token 并取回身份；过期或不存在返回 null */
export const resolveSession = async (token: string): Promise<SessionActor | null> => {
  if (!token || token.length !== 64) return null;

  const row = await queryOne<{
    account_id: string;
    profile_id: string | null;
    username: string | null;
    display_name: string | null;
    membership_status: 'active' | 'suspended' | 'removed' | null;
    is_disabled: boolean;
  }>(
    `SELECT s.account_id,
            p.id           AS profile_id,
            p.username,
            p.display_name,
            m.status       AS membership_status,
            a.is_disabled
       FROM sessions s
       JOIN accounts a ON a.id = s.account_id
       LEFT JOIN profiles p ON p.account_id = a.id
       LEFT JOIN memberships m ON m.user_id = p.id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );

  if (!row || row.is_disabled) return null;

  return {
    accountId: row.account_id,
    profileId: row.profile_id,
    username: row.username,
    displayName: row.display_name,
    membershipStatus: row.membership_status,
  };
};

export const destroySession = async (token: string): Promise<void> => {
  if (!token) return;
  await query(`DELETE FROM sessions WHERE token_hash = $1`, [sha256(token)]);
};

/** 撤销某账号的全部会话（改密码、注销时用） */
export const destroyAllSessions = async (accountId: string): Promise<void> => {
  await query(`DELETE FROM sessions WHERE account_id = $1`, [accountId]);
};

/** 清理过期会话（由定时任务或登录时调用） */
export const purgeExpiredSessions = async (): Promise<number> => {
  const result = await query(`DELETE FROM sessions WHERE expires_at <= now()`);
  return result.rowCount ?? 0;
};

/** Cookie 选项 */
export const sessionCookieOptions = (expiresAt: Date) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  // HTTPS 部署下必须为 true（防中间人截获会话）；
  // 本地 http://localhost 开发时 Chrome 仍允许 Secure cookie，故默认 true。
  secure: env.cookieSecure,
  path: '/',
  expires: expiresAt,
});
