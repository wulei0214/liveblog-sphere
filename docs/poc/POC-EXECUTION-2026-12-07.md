# POC 执行记录（C1-01 / C1-02 第一批）

- 执行日期：2026-12-07
- 执行方式：agent 通过 `supabase db push` + 直连 PostgreSQL（pg 客户端，仓库外临时安装）
- 项目：`liveblog-poc-2026`
- **项目 ref：`tcldwpnusejqeqaypzoy`**（独立 POC 项目，非历史 ref）
- 数据库：PostgreSQL **17.12**（aarch64）
- 数据性质：**全部为合成数据**，无任何真实个人信息
- 状态：migration + seed + C1-02 扩展 + RLS 身份矩阵 = **已完成实测**；Advisors / 网络延迟 / 邮件送达 / 微信真机 / 法律审查 = 未完成（见 §7）

> 本文只记录**实际执行并观察到输出**的结果。没有输出的一律写「未执行」。

## 1. Migration 执行结果 ✅

命令：`supabase db push --remote=tcldwpnusejqeqaypzoy`

| 项 | 实测值 |
|---|---|
| 应用 migration | `20261207000001_poc_identity_content_schema.sql`（1 个） |
| 执行结果 | `Finished supabase db push.` exit 0 |
| public 表数 | **15**：categories, comments, community_memberships, community_settings, favorites, invitation_events, invitations, member_permission_events, member_permissions, membership_events, post_revisions, post_tags, posts, profiles, tags |
| RLS 启用表数 | **15 / 15**（全部启用） |
| RLS policy 数 | **23** |
| 列级授权条目 | **1071** |
| `current_profile_id` | `security_definer = true`，`proconfig = ["search_path=\"\""]` ✅ |
| 触发器数 | 9（含 `posts_enforce_public_posts_setting`、`comments_enforce_reply_depth_one`、各表 `set_updated_at`） |

## 2. Seed 执行结果 ✅

期间发现并修正 **3 个真实约束冲突**（全部是 seed 写错，约束本身正确）：

| # | 错误 | 根因 | 处理 |
|---|---|---|---|
| 1 | `invitations_contact_binding` 违反 | 终态邀请只清了 `bound_contact_hash`，未清 `bound_contact_type` | 终态同时置 NULL |
| 2 | `invitations_expiry_after_creation` 违反 | expired 邀请 `created_at` 默认 now()，晚于过去的 `expires_at` | 显式给 `created_at`（早于 expires_at） |
| 3 | `Public post publishing is disabled for this community` | seed 试图插入 `visibility='public'` 文章 | **移除**。这是**正面证据**：`public_posts_enabled=false` 的触发器真实生效 |

**自检实测（与期望逐项核对）：**

| 查询 | 期望 | 实测 | 结论 |
|---|---|---|---|
| memberships 状态 | active 5 / suspended 1 / removed 2 | active 5 / suspended 1 / removed 2 | ✅ |
| 活跃权限 | publish 3 / manage 2 / moderate 2 | publish 3 / manage 2 / moderate 2 | ✅（含 owner，此前文档期望值算漏 owner，已修正） |
| posts 状态 | published 3 / draft 2 / archived 1 | published 3 / draft 2 / archived 1 | ✅ |
| comments / favorites | 3 / 2 | 3 / 2 | ✅ |
| profiles | 8 | 8 | ✅ |
| invitations 四态 | 1/1/1/1 | 1/1/1/1 | ✅ |

**Auth 绑定**：创建 7 个合成 `auth.users`（`poc-*@example.invalid`）并绑定 `profiles.auth_user_id`，**7/7 成功**；`poc-tombstone` 按设计不绑定。

## 3. C1-02 PGroonga ✅

| 检查项 | 实测 |
|---|---|
| 0.1 扩展在可用列表 | ✅ `pgroonga 3.2.5`、`pgroonga_database 3.2.5` |
| 0.2 启用扩展 | ✅ `CREATE EXTENSION IF NOT EXISTS pgroonga` 成功 |
| 0.3 版本 | ✅ `pgroonga 3.2.5` |
| 其他可用 | `pg_trgm 1.6`、`vector 0.8.2`；**无 zhparser / pg_jieba** |

**索引与检索实测**（`tokenizer='TokenBigram'`，标题 + 正文各一个索引）：

| 查询 | 结果 |
|---|---|
| `title &@~ '合成'` | 5 篇（超级用户视角，含草稿/归档/软删） |
| `title &@~ '暂停作者'` | 1 篇（分词准确） |
| `title &@~ '量子纠缠坍缩'` | 0 篇 |
| `content_markdown &@~ 'synthetic React'` | 0 篇（语料中无该词组） |
| `EXPLAIN` | **`Index Scan using poc_posts_title_pgroonga`** + `Index Cond: (title &@~ '合成')` ✅ 索引真实生效 |

## 4. RLS fail-closed ✅

| 会话 | 操作 | 实测 |
|---|---|---|
| `anon` | 读 posts / profiles / favorites | **`permission denied`**（连表权限都没有） |
| `anon` | PGroonga 检索 | **`permission denied`** |
| `authenticated` 无 profile | 读 posts / profiles / memberships / favorites / settings | 全部 **0 行** |
| `authenticated` 无 profile | 建文章 | **RLS 拒绝** |
| `authenticated` 无 profile | 读 `directory_visible` 内部列 | **`permission denied`**（列级授权生效） |
| `authenticated` 无 profile | PGroonga 检索 | **0 行**（搜索不绕过 RLS） |
| 对照：postgres 超级用户 | `SELECT count(*) FROM posts` | **5**（证明上面 0 行是拦截而非无数据） |

## 5. 完整身份矩阵 ✅ 36 / 36

模拟方式：`SET LOCAL ROLE authenticated` + `request.jwt.claims = {"sub": <合成 uuid>}`，每用例独立事务并 ROLLBACK。

| 身份 | 通过的关键用例子集 |
|---|---|
| **reader** | 读成员可见已发布 ✅ / 读暂停作者历史文章 ✅ / 读自己收藏 ✅ / 加评论 ✅ ‖ 读他人草稿 0 行 / 读他人软删 0 行 / 读他人收藏 0 行 / 建文章被拒 |
| **publisher** | 建草稿 ✅ / **编辑自己的草稿 ✅** ‖ 编辑他人文章 0 行（超级用户复核标题未被篡改）/ 读他人草稿 0 行 / 写 `visibility=public` 被拒 / 读他人收藏 0 行 |
| **manager**（仅 manage_members） | 读成员资料 6 行 ✅ / 读成员关系 ✅ / 读权限表 ✅ ‖ 建文章被拒（**不继承 publish_posts**）/ 读他人收藏 0 行 |
| **moderator**（仅 moderate_content） | 读已发布 ✅ ‖ 读他人草稿 0 行 / 建文章被拒（**不继承 publish_posts**） |
| **suspended** | 读自己资料 ✅ ‖ 读他人资料 0 行 / 读成员区文章 0 行 / 建文章被拒（**有 publish_posts 但非 active 不得写作**） |
| **removed** | 读自己资料 ✅（用于展示移除提示）‖ 读他人资料 0 行 / 读成员区文章 0 行 / 建文章被拒 |
| **owner** | 读自己草稿 ✅ / 读自己软删文章 ✅ / 改自己资料 ✅ ‖ **读他人私人收藏 0 行（管理员无越权）** / 读 `directory_visible` 被拒 / 读 `auth_user_id` 被拒 |

> 两项曾标记「失败」，经复核均为**测试判定写错**而非安全缺陷：UPDATE 的 RLS 拒绝方式是「0 行受影响」而非报错；removed 读到的那 1 行是**自己的** profile。

## 6. 执行中发现的设计-实现一致性问题

| # | 问题 | 性质 |
|---|---|---|
| 1 | 终态邀请必须同时清 `bound_contact_type` 与 `bound_contact_hash` | 设计文档 §4.3 只说「仅 pending 非空」，未明确 type 与 hash 同对。**约束正确，文档可更精确** |
| 2 | 过期邀请需 `created_at < expires_at` | 约束正确，seed 需显式给历史时间 |
| 3 | `public` 文章写入被触发器拒绝 | **设计正确且已生效**，作为负向用例通过 |
| 4 | 列级授权导致「读自己 profile」在无绑定会话下是 `permission denied` 而非 0 行 | 符合最小授权；`AuthContext` 的 `select` 白名单（DB-10A）与之匹配 |

## 7. 未完成项（如实记账）

| 项 | 原因 | 谁能做 |
|---|---|---|
| Advisors（Security/Performance） | Management API 返回 **403**：`account does not have necessary privileges` | 你在 Dashboard 手动运行并导出 |
| 三运营商网络延迟 / 东京对照 | 需真实网络环境 | 人工 |
| OTP 邮件送达（QQ/163/126/Outlook/Gmail） | 需真实收件箱 | 人工（用自建合成邮箱） |
| 微信 iOS/Android fragment | 需真机 | 人工 |
| Storage 私有桶 + 签名 URL | 需 Storage API/service key 或 Dashboard 操作 | 人工或补 service_role |
| C2-01 法律审查 | 需法律顾问书面意见 | 人工 |

## 8. 证据文件

- 身份矩阵原始结果：执行时输出 36 行逐条 ✅（本文 §5 为汇总）；原始 JSON 存于执行机 `F:\DSH\tmp\rls-matrix-result.json`（未入库，含测试明细）
- 本文所有数字均来自实际 SQL 查询输出，可通过重跑 `docs/poc/` 中的步骤复现

## 9. 复现方式

```powershell
# 1) 迁移（需 DB 密码）
npx supabase db push --remote=<poc-ref> --password=<db-password> --yes

# 2) seed（需 pg 客户端；任一方式）
#    方式 A：Dashboard SQL Editor 粘贴 supabase/seed/poc_synthetic_data.sql
#    方式 B：node + pg 连接 postgresql://postgres:<pass>@db.<ref>.supabase.co:5432/postgres

# 3) 自检
#    见 supabase/seed/poc_synthetic_data.sql 文件末尾的注释 SQL
```
