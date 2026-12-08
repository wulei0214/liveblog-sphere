/**
 * 首次初始化脚本：创建 Owner 账号 + 生成首个邀请码
 *
 * 运行：cd /opt/liveblog/server && node --import tsx bootstrap-owner.mjs
 * 幂等：账号已存在则跳过创建，但仍会输出新的邀请码
 */
import pg from 'pg';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashPassword } from './auth/password.ts';

const OWNER_EMAIL = process.env.OWNER_EMAIL ?? 'admin@liveblog.local';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD ?? 'OwnerInit#2026';
const OWNER_USERNAME = process.env.OWNER_USERNAME ?? 'owner';

const dbUrl = readFileSync('/opt/liveblog/db-url.txt', 'utf8').trim().replace(/^DATABASE_URL=/, '');
const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

let ownerId;
const existing = await client.query('SELECT id FROM accounts WHERE lower(email) = lower($1)', [OWNER_EMAIL]);

if (existing.rowCount) {
  console.log(`[skip] 账号已存在: ${OWNER_EMAIL}`);
  const p = await client.query(
    `SELECT p.id FROM profiles p JOIN accounts a ON a.id = p.account_id WHERE a.id = $1`,
    [existing.rows[0].id]
  );
  ownerId = p.rows[0]?.id;
  if (!ownerId) {
    const ins = await client.query(
      `INSERT INTO profiles (account_id, username, display_name) VALUES ($1, $2, $2) RETURNING id`,
      [existing.rows[0].id, OWNER_USERNAME]
    );
    ownerId = ins.rows[0].id;
  }
} else {
  const hash = await hashPassword(OWNER_PASSWORD);
  const acc = await client.query(
    `INSERT INTO accounts (email, password_hash) VALUES ($1, $2) RETURNING id`,
    [OWNER_EMAIL, hash]
  );
  const accountId = acc.rows[0].id;
  const prof = await client.query(
    `INSERT INTO profiles (account_id, username, display_name) VALUES ($1, $2, $2) RETURNING id`,
    [accountId, OWNER_USERNAME]
  );
  ownerId = prof.rows[0].id;
  console.log(`[created] 账号: ${OWNER_EMAIL} / 密码: ${OWNER_PASSWORD}`);
}

// 成员资格
await client.query(
  `INSERT INTO memberships (user_id, status, join_method) VALUES ($1, 'active', 'admin_added')
   ON CONFLICT (user_id) DO NOTHING`,
  [ownerId]
);
// Owner 三项权限
for (const code of ['publish_posts', 'manage_members', 'moderate_content']) {
  await client.query(
    `INSERT INTO member_permissions (user_id, permission_code, grant_source)
     VALUES ($1, $2, 'owner_setup') ON CONFLICT (user_id, permission_code) DO NOTHING`,
    [ownerId, code]
  );
}

// 生成首个邀请码（7 天有效）
const code = randomBytes(24).toString('hex');
const codeHash = createHash('sha256').update(code).digest('hex');
await client.query(
  `INSERT INTO invitations (code_hash, created_by, expires_at, note)
   VALUES ($1, $2, now() + interval '7 days', 'bootstrap')`,
  [codeHash, ownerId]
);

console.log('---');
console.log(`OWNER_EMAIL=${OWNER_EMAIL}`);
console.log(`OWNER_USERNAME=${OWNER_USERNAME}`);
console.log(`INVITE_CODE=${code}`);

await client.end();
