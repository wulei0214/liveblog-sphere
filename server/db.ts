/**
 * PostgreSQL 连接池与查询辅助
 *
 * 约定：
 * - 所有 SQL 使用参数化查询（$1/$2），禁止字符串拼接
 * - withTransaction 提供原子多表写入（邀请领取、权限变更等）
 */
import pg from 'pg';
import { env } from './env.ts';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (error) => {
  console.error('[db] 连接池异常:', error.message);
});

/** 单次查询（自动从池中取连接） */
export const query = async <T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<pg.QueryResult<T>> => {
  return pool.query<T>(text, params as never[]);
};

/** 取单行，无结果为 null */
export const queryOne = async <T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<T | null> => {
  const result = await query<T>(text, params);
  return result.rows[0] ?? null;
};

/**
 * 事务包装：回调内的所有查询共用同一连接。
 * 抛错即回滚。
 */
export const withTransaction = async <R>(
  fn: (client: pg.PoolClient) => Promise<R>
): Promise<R> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('[db] 回滚失败:', (rollbackError as Error).message);
    }
    throw error;
  } finally {
    client.release();
  }
};

/** 健康检查 */
export const ping = async (): Promise<boolean> => {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (error) {
    console.error('[db] ping 失败:', (error as Error).message);
    return false;
  }
};

export const closePool = async (): Promise<void> => {
  await pool.end();
};
