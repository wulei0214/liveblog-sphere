#!/usr/bin/env node
/**
 * 应用数据库 schema：node scripts/apply-schema.mjs
 *
 * 幂等：schema.sql 全部使用 CREATE ... IF NOT EXISTS / DO 块。
 * 需要环境变量 DATABASE_URL。
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('缺少环境变量 DATABASE_URL');
  process.exit(1);
}

const schemaPath = path.resolve('db/schema.sql');
if (!fs.existsSync(schemaPath)) {
  console.error(`找不到 ${schemaPath}`);
  process.exit(1);
}

const sql = fs.readFileSync(schemaPath, 'utf8');
const client = new pg.Client({ connectionString: url });

try {
  await client.connect();
  console.log('已连接数据库，开始应用 schema…');
  await client.query(sql);
  console.log('✅ schema 应用完成');

  const tables = await client.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY 1`
  );
  console.log(`public 表数：${tables.rowCount}`);
  console.log(tables.rows.map((r) => r.table_name).join(', '));
} catch (error) {
  console.error('❌ 失败:', error.message);
  if (error.position) console.error('position:', error.position);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
