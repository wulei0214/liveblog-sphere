# POC 测试账号清单与 Profile 绑定

- 用途：C1-01 身份矩阵验证。**全部为合成邮箱**，禁止使用真实个人邮箱。
- 前提：已执行 migration 0001 与 `seed/poc_synthetic_data.sql`。

## 1. 为什么需要单独创建 Auth 用户

`seed` 只写业务表（`profiles` / `community_memberships` / `member_permissions` …），
`profiles.auth_user_id` 全部为 `NULL`。原因：

- 禁止在 seed 中伪造 `auth.users` 行（脆弱且可能绕过 Auth 的加密/校验路径）；
- Auth 用户必须由 Supabase Auth 真实创建（Dashboard / Admin API / `supabase.auth.admin.createUser`）；
- 只有拿到真实 Auth UUID 后，才能通过受信任更新绑定 `profiles.auth_user_id`。

## 2. 账号与绑定映射

| 身份 | 合成邮箱 | profile id | 期望绑定后能力 |
|---|---|---|---|
| Owner | `poc-owner@example.invalid` | `11111111-…-111111111111` | 三项权限全有 |
| Publisher | `poc-publisher@example.invalid` | `22222222-…-222222222222` | 仅 publish_posts |
| Reader | `poc-reader@example.invalid` | `33333333-…-333333333333` | 无权限（仅阅读） |
| Manager | `poc-manager@example.invalid` | `44444444-…-444444444444` | 仅 manage_members |
| Moderator | `poc-moderator@example.invalid` | `55555555-…-555555555555` | 仅 moderate_content |
| Suspended | `poc-suspended@example.invalid` | `66666666-…-666666666666` | 有 publish_posts 但 membership=suspended |
| Removed | `poc-removed@example.invalid` | `77777777-…-777777777777` | membership=removed |
| Tombstone | `poc-tombstone@example.invalid` | `88888888-…-888888888888` | is_anonymized=true，无 auth 绑定（终态） |
| **Auth-only** | `poc-auth-only@example.invalid` | **无 profile** | 仅 Auth 身份，无成员区任何访问权 |

> `example.invalid` 是保留域名，永远无法真实收信，天然避免误用真实邮箱；OTP 送达测试另用你自建的合成收件箱。

## 3. 创建与绑定步骤

### 3.1 创建 Auth 用户（二选一）

**A. Dashboard**：Authentication → Users → Add user，逐个创建上表邮箱，确认邮箱标记为已验证。

**B. Admin API / SQL**（需 service_role key，禁止写入前端代码）：

```ts
// 仅在受信任脚本中执行；不要把 service_role key 提交到仓库
const { data, error } = await supabase.auth.admin.createUser({
  email: 'poc-publisher@example.invalid',
  email_confirm: true,
});
```

### 3.2 绑定 profile（受信任 SQL，service_role/postgres 执行）

```sql
-- 用上一步返回的真实 Auth UUID 替换 <AUTH_UUID>
UPDATE public.profiles
SET auth_user_id = '<AUTH_UUID>', updated_at = now()
WHERE id = '22222222-2222-4222-8222-222222222222'
  AND auth_user_id IS NULL;   -- 防止重复绑定
```

**约束校验（必须都通过，否则记录失败）：**

```sql
-- 1) 每个 auth_user_id 唯一
SELECT auth_user_id, count(*) FROM public.profiles
WHERE auth_user_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;   -- 期望 0 行

-- 2) 除 Auth-only 外，全部 profile 已绑定
SELECT id, username FROM public.profiles
WHERE auth_user_id IS NULL AND is_anonymized = false;            -- 期望仅 0 行（tombstone 例外）
```

### 3.3 Auth-only 用户

`poc-auth-only@example.invalid` 故意**不绑定任何 profile**。用于验证：
- 可以登录（Auth 成功）；
- 读不到任何业务表数据（无 membership → RLS 全拒）；
- 不能创建文章、评论、收藏。

## 4. 绑定后即时验证 SQL（service_role）

```sql
-- 期望：owner=3, publisher=1, manager=1, moderator=1, suspended=1, reader=0
SELECT p.username, count(mp.id) FILTER (WHERE mp.is_active) AS active_permissions
FROM public.profiles p
LEFT JOIN public.member_permissions mp ON mp.user_id = p.id
GROUP BY p.username ORDER BY p.username;

-- 期望：active=5, suspended=1, removed=2
SELECT status, count(*) FROM public.community_memberships GROUP BY 1 ORDER BY 1;
```

## 5. 证据要求

每次创建/绑定后保存：
- Auth 用户 UUID 与 profile id 的映射（**不含密码、OTP**）；
- 绑定 SQL 的执行输出；
- 上述两条校验 SQL 的实际结果（截图或文本）。

未保存证据的步骤视为未执行。
