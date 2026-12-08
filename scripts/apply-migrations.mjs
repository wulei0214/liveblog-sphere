#!/usr/bin/env node
/**
 * 数据库迁移执行器（V0.7 R-08）
 *
 * 用法：
 *   npm run db:migrate                    应用所有未执行的迁移
 *   npm run db:migrate -- --baseline 0004 把 0001–0004 登记为已应用（不执行）
 *
 * 设计（docs/剩余功能设计文档-V0.7.md §4.2）：
 * - 记录表 schema_migrations (filename, applied_at)
 * - 按文件名升序应用；已记录的跳过
 * - 每个文件单独事务：先剥离文件内 BEGIN/COMMIT，再统一包事务
 * - 「执行文件」与「写记录」同事务，保证一致
 * - --baseline：登记为已应用但不执行（用于已有结构的库）
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ?? path.resolve('/opt/liveblog/db/migrations');

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('缺少环境变量 DATABASE_URL');
  process.exit(1);
}

// ---- 解析参数 ----
const args = process.argv.slice(2);
const baselineIdx = args.indexOf('--baseline');
const baselineTarget = baselineIdx >= 0 ? args[baselineIdx + 1] : null;

// ---- 连接 ----
const client = new pg.Client({ connectionString: url });

const ensureRecordTable = async () => {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
};

const stripBeginCommit = (sql) => {
  // 去掉文件首尾的 BEGIN; / COMMIT;（执行器统一包事务）
  let text = sql.trim();
  text = text.replace(/^\s*BEGIN;?\s*/i, '').replace(/\s*COMMIT;\s*$/i, '');
  return text;
};

try {
  await client.connect();

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`迁移目录不存在: ${MIGRATIONS_DIR}`);
    process.exit(1);
  }

  await ensureRecordTable();

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.rollback.sql'))
    .sort();

  if (files.length === 0) {
    console.log('迁移目录为空');
    process.exit(0);
  }

  // ---- 基线模式 ----
  if (baselineTarget) {
    const toBaseline = files.filter((f) => f.slice(0, 4) <= baselineTarget.slice(0, 4));
    const applied = await client.query('SELECT filename FROM schema_migrations');
    const appliedSet = new Set(applied.rows.map((r) => r.filename));

    let registered = 0;
    for (const f of toBaseline) {
      if (!appliedSet.has(f)) {
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [f]);
        console.log(`登记（不执行）: ${f}`);
        registered++;
      }
    }
    console.log(`基线登记完成：新登记 ${registered} 个，此前已登记 ${appliedSet.size} 个`);
    console.log(`提示：这些迁移的结构变更应已在目标库中实际应用过；若没有，请先手工执行`);
    process.exit(0);
  }

  // ---- 常规应用模式 ----
  const applied = await client.query('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(applied.rows.map((r) => r.filename));

  const pending = files.filter((f) => !appliedSet.has(f));
  if (pending.length === 0) {
    console.log('无待应用迁移');
    process.exit(0);
  }

  console.log(`待应用 ${pending.length} 个迁移：`);
  pending.forEach((f) => console.log(`  • ${f}`));

  let appliedCount = 0;
  for (const file of pending) {
    const full = path.join(MIGRATIONS_DIR, file);
    const sql = fs.readFileSync(full, 'utf8');
    const body = stripBeginCommit(sql);

    try {
      await client.query('BEGIN');
      await client.query(body);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`✓ 已应用: ${file}`);
      appliedCount++;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error(`✗ ${file} 失败: ${error.message}`);
      console.error('已回滚，后续迁移不执行。');
      process.exit(1);
    }
  }

  console.log(`\n完成：本次应用 ${appliedCount} 个迁移`);

  // 再次确认
  const check = await client.query('SELECT count(*)::int AS n FROM schema_migrations');
  console.log(`已记录迁移总数: ${check.rows[0].n}`);
} catch (error) {
  console.error('执行失败:', error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}