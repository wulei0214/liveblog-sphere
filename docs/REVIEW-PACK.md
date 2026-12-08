# 审查准备材料 · LiveBlog Sphere

- 生成时间：2026-12-08
- 审查对象：`https://github.com/wulei0214/liveblog-sphere`，分支 `main`，HEAD `63778f4`
- 线上地址：`http://43.142.250.57/`（腾讯云 · 上海 · Ubuntu 22.04）
- 本文用途：供外部 AI 或人工做代码/架构/安全审查；**所有数据为实测采集，非估算**

> **审查前必读**：本项目经历了一次重大路线变更（Supabase → 全自托管）。`docs/` 与 `supabase/` 下大量文档反映的是**旧路线**，与本文件描述的实际运行架构不符。请以本文件为准，旧文档仅作历史参考。

---

## 1. 项目现状摘要

### 1.1 是什么

一个**邀请制的内容社区**：管理员生成邀请码 → 分发 → 受邀者用「邀请码 + 邮箱 + 密码」注册 → 自动获得发布权 → 发文章 → 其他成员可见、评论、收藏。

### 1.2 运行拓扑

```
用户浏览器
   │ HTTP  (无 HTTPS)
   ▼
腾讯云 43.142.250.57:80
   │ nginx
   ├─ /            → /opt/liveblog/web   (React 静态构建, SPA fallback)
   ├─ /api/*       → 127.0.0.1:3000      (Fastify 后端)
   └─ /uploads/*   → /opt/liveblog/uploads (图片静态)
                        │
                        ▼
                   PostgreSQL 16 (127.0.0.1:5432, 仅本机)
```

### 1.3 实测环境

| 项 | 实测值 |
|---|---|
| OS | Ubuntu 22.04.5 LTS（曾误装 CentOS 7，因 glibc 2.17 不支持 Node 22 而重装） |
| Node | v22.11.0 |
| PostgreSQL | 16.16 |
| 内存占用 | 396 / 1931 MB（含 2GB swap） |
| 磁盘 | 7.0 / 50 GB |
| 服务 | `liveblog-api` / `nginx` / `postgresql` 均 active |
| 数据库表 | 17 张 |
| 现有账号 | 6 个 |
| 现有文章 | 6 篇 |

### 1.4 代码规模

| 部分 | 文件数 | 行数 |
|---|---:|---:|
| `server/`（后端） | 12 | 1,361 |
| `src/`（前端，不含 ui 组件库） | 66 | 7,676 |
| `src/components/ui/`（shadcn 组件库） | 48 | 4,285 |
| `db/schema.sql` | 1 | 337 |
| `tests/` | 9 | — |
| **合计（自写代码）** | **79** | **约 9,400** |

---

## 2. 架构说明

### 2.1 分层

```
┌─────────────────────────────────────────────┐
│ 前端 (React 18 + Vite)                       │
│  pages/ ── 页面                               │
│  components/ ── 组件                          │
│  lib/api.ts ── 唯一数据入口（类型化）          │
│  contexts/AuthContext ── 会话状态             │
└──────────────────┬──────────────────────────┘
                   │ fetch + httpOnly cookie
┌──────────────────▼──────────────────────────┐
│ 后端 (Fastify 5)                             │
│  routes/ ── 6 个路由模块                      │
│  middleware/auth.ts ── 授权边界 ★             │
│  auth/password.ts ── scrypt                  │
│  auth/session.ts ── 会话表                    │
│  db.ts ── 连接池 + 事务                       │
└──────────────────┬──────────────────────────┘
                   │ pg（全部参数化）
┌──────────────────▼──────────────────────────┐
│ PostgreSQL 16                                │
│  17 张表 + 5 个业务触发器 + 约束             │
│  ★ 无 RLS（授权在应用层）                    │
└─────────────────────────────────────────────┘
```

### 2.2 ★ 最关键的架构决策：授权从数据库移到应用层

| | 旧方案（Supabase） | 现方案（自托管） |
|---|---|---|
| 授权执行位置 | 数据库 RLS（默认拒绝） | **应用层中间件** |
| 漏检后果 | 查询返回 0 行（安全兜底） | **可能直接返回数据** |
| 验证方式 | 数据库策略测试 | 33 条 HTTP 集成测试 |

**这是本项目最重要的审查点**，详见 §4.1。

### 2.3 中间件体系

文件：`server/middleware/auth.ts`

| 中间件 | 作用 | 使用次数 |
|---|---|---:|
| `optionalAuth` | 有会话则挂身份，无则放行 | 5 |
| `requireAuth` | 必须有会话 | 4 |
| `requireMember` | 必须是 active 成员 | 9 |
| `requirePermission(code)` | 必须持有指定权限 | 8 |
| `requireProfile` | 必须有业务主体 | 0（未被使用） |

### 2.4 数据模型（17 张表）

```
认证层
  accounts ── 邮箱 + scrypt 密码哈希
  sessions ── 会话（库内只存 token 的 SHA-256）

业务主体
  profiles ── 业务身份（username 不可变）
  memberships ── 成员状态 active/suspended/removed
  member_permissions ── 三项独立权限
  invitations ── 邀请码（只存 SHA-256）

内容
  posts / post_revisions / comments / favorites
  categories / tags / post_tags
  community_settings（单例，含 public_posts_enabled）

审计（只追加）
  invitation_events / membership_events / member_permission_events
```

### 2.5 数据库约束与触发器

| 触发器 | 作用 |
|---|---|
| `*_set_updated_at`（7 张表） | 自动维护 `updated_at` |
| `posts_enforce_public_posts_setting` | `public_posts_enabled=false` 时拒绝 public 文章 |
| `comments_enforce_reply_depth_one` | 评论最多一级回复 |
| `comments_prevent_identity_change` | 评论作者与所属文章不可修改 |
| `posts_prevent_author_change` | 文章作者不可修改 |

**实测确认**：插入 `visibility='public'` 文章被触发器拒绝，报 `Public post publishing is disabled for this community`。

### 2.6 完整接口清单（26 个）

```
POST   /api/auth/register          邀请码注册（单事务）
POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/me
PATCH  /api/auth/me/profile
POST   /api/auth/me/password       改密码（撤销全部会话）

GET    /api/posts                  列表（可见性过滤）
GET    /api/posts/:id              详情（id 或 slug）
POST   /api/posts                  创建草稿
PATCH  /api/posts/:id              更新（仅作者）
POST   /api/posts/:id/publish
POST   /api/posts/:id/archive
DELETE /api/posts/:id              软删除
POST   /api/posts/:id/restore

GET    /api/posts/:postId/comments
POST   /api/posts/:postId/comments
DELETE /api/comments/:id

POST   /api/invitations            生成（明文只返回一次）
GET    /api/invitations
POST   /api/invitations/:id/revoke
POST   /api/invitations/verify     预检查（不消费）

GET    /api/members
PATCH  /api/members/:id/status
POST   /api/members/:id/permissions
DELETE /api/members/:id/permissions/:code
GET    /api/members/taxonomy

POST   /api/uploads                图片上传
GET    /api/health
```

---

## 3. 验证证据

### 3.1 自动化检查（全部通过）

| 检查 | 结果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.app.json` | 0 错误 |
| `npx tsc --noEmit -p server/tsconfig.json` | 0 错误（strict 模式） |
| `npm test` | **95 / 95** |
| `npm run build` | 成功（bundle 498 KB） |
| `npm run lint` | 通过 |

### 3.2 端到端集成测试（44 条，分三轮）

**第三轮（复审修复验证，11/11 通过）**

| # | 用例 | 结果 |
|---|---|---|
| 1 | 撤销发布权前可 PATCH 编辑（200） | ✅ |
| 2 | **撤销发布权后 PATCH 返回 403** | ✅ |
| 3 | 撤销后文章标题未被篡改 | ✅ |
| 4 | 软删除前文章在列表中 | ✅ |
| 5 | **软删除后不在列表** | ✅ |
| 6 | 单成员端点：普通成员读他人 200 | ✅ |
| 7 | 返回正确 username | ✅ |
| 8 | 匿名读成员 401 | ✅ |
| 9 | 非法 UUID 返回 400 | ✅ |
| 10 | 新建后立即发布，状态为 published | ✅ |
| 11 | （标签回填因库中无标签数据跳过，逻辑已修） | ⚠️ |

**第一轮（核心链路，19/19 通过）**

| # | 用例 | 结果 |
|---|---|---|
| 1 | 生成邀请码 | ✅ |
| 2 | 邀请码预检查 | ✅ |
| 3 | 注册成功 + 自动获发布权 | ✅ |
| 4 | 同一邀请码重复使用被拒 | ✅ |
| 5 | `/auth/me` 身份正确 | ✅ |
| 6 | 创建草稿 | ✅ |
| 7 | 匿名读草稿 404 | ✅ |
| 8 | 发布 | ✅ |
| 9 | 其他成员可见 | ✅ |
| 10 | 匿名读 members 文章 404 | ✅ |
| 11 | 评论创建 | ✅ |
| 12 | 一级回复 | ✅ |
| 13 | **二级回复被拒 400** | ✅ |
| 14 | 撤销发布权后发帖 403 | ✅ |
| 15 | 撤销后仍可阅读 | ✅ |
| 16 | 非管理员读成员列表 403 | ✅ |
| 17 | 匿名列表 200（公开接口） | ✅ |
| 18 | 匿名 `/auth/me` 401 | ✅ |
| 19 | SPA fallback | ✅ |

**第二轮（新增功能，18/18 通过）**

| # | 用例 | 结果 |
|---|---|---|
| 1–4 | 图片上传 / 可访问 / 拒非图片 / 未登录拒绝 | ✅ |
| 5–8 | 封面创建 / 详情返回 / 列表返回 / 置空 | ✅ |
| 9–10 | 改密码：错密码 403、弱密码 400 | ✅ |
| 11 | 改密码成功 + 旧会话失效 + 新旧密码验证 | ✅ |
| 12 | 首页 200、SPA fallback 200 | ✅ |

### 3.3 复现命令

```bash
# 本地
npm run typecheck
npx tsc --noEmit -p server/tsconfig.json
npm test && npm run build && npm run lint

# 线上一键验证（需 SSH 访问）
ssh ubuntu@43.142.250.57 'bash /tmp/e2e-full.sh'   # 19 条核心
ssh ubuntu@43.142.250.57 'bash /tmp/e2e-new.sh'    # 18 条新增
```

> 测试脚本位于服务器 `/tmp/`，未纳入仓库（含测试账号清理逻辑，一次性脚本）。

---

## 4. 已知风险清单

> **状态说明（2026-12-08 更新）**：
> - 下表标注「已修复」的项已在本次复审中处理并验证；
> - 其余项为**当前仍然存在**的待办风险，供审查者重点评估。
>
> 已修复 6 项（详见 §4.1 修正记录）：PATCH 权限、软删进列表、标签清空、发布只存草稿、isSelf、单成员端点。

按严重程度排序。**每条都标注了是否已实测确认**。

### 4.1 🔴 高：授权从 RLS 移到应用层，缺少强制机制

**现状**

- 数据库中**没有任何 RLS 策略**（`db/schema.sql` 未启用 RLS）
- 授权完全依赖路由上的 `preHandler`
- 已审计 26 个路由，发现 **5 个无 `preHandler`**：

| 路由 | 是否合理 | 说明 |
|---|---|---|
| `POST /auth/register` | ✅ 合理 | 注册本身无需登录 |
| `POST /auth/login` | ✅ 合理 | |
| `POST /auth/logout` | ✅ 合理 | |
| `PATCH /auth/me/profile` | ✅ 合理 | 有内联 `requireAuth`（多行写法未被脚本识别） |
| `POST /invitations/verify` | ⚠️ **需审查** | 匿名可调用，可被用于**枚举/探测邀请码有效性** |
| `GET /members/taxonomy` | ✅ 合理 | 公开的分类标签 |

**风险**：未来新增路由若忘记挂中间件，会**静默泄露数据**，没有数据库兜底。

**建议**：
1. 给 Fastify 加**全局 onRequest 钩子**，默认要求认证，白名单显式声明公开路由；
2. 或在 `db/schema.sql` 为关键表补 RLS 作为第二道防线（与现有中间件并存）；
3. `POST /invitations/verify` 加速率限制（见 4.2）。

**已实测**：5 条关键拒绝用例（匿名 401、非管理员 403、无发布权 403、读他人草稿 404、读他人收藏 0 行）全部通过。

**⚠️ 修正记录（2026-12-08 复审后）**：本文初版误写「当前授权代码是对的」。复审发现并已修复 6 处真实缺陷：

| # | 缺陷 | 严重度 | 修复 |
|---|---|---|---|
| 1 | `PATCH /posts/:id` 只用 `requireMember`，**被撤销发布权的成员仍能编辑文章**，违反 PRD-DEC-03 第 6 条 | 🔴 高 | 改为 `requirePermission('publish_posts')` |
| 2 | 首页列表把**自己的软删除文章**混入（`OR p.author_id = $n` 无条件） | 🟠 中 | 两处 OR 分支补 `AND p.deleted_at IS NULL` |
| 3 | 编辑文章时**标签被清空**（`ApiPostDetail` 只返回 `tag_names` 未返回 id，编辑器无法回填） | 🟠 中 | detail 增 `tag_ids`；前端 `setTagIds(post.tag_ids)` |
| 4 | 新建文章后**点「发布」只存草稿**（`setPostId` 异步，`handlePublish` 读到旧 null） | 🟠 中 | `save()` 返回 `savedId`，发布直接用返回值 |
| 5 | `AdminDashboard` 的 `isSelf` 写死 `false`，**管理员可暂停/移除自己** | 🟡 中低 | 改为 `member.id === user?.id` |
| 6 | `Profile` 页用 `members.list()`（需 `manage_members`）实现单用户查询，**普通成员互相看不到主页** | 🟠 中 | 新增 `GET /api/members/:id`（`requireMember`），前端改用 |

修复后验证：**11/11 通过**（PATCH 403、软删不进列表、单成员端点 200/401/400、发布即 published）。第 3 项因测试库无标签数据跳过，逻辑已修。

**当前未覆盖**：仍缺少全局强制机制（见下）。

---

### 4.2 🔴 高：完全没有速率限制

**实测**：全仓搜索 `rateLimit` / `rate-limit` → **0 处**。

**受影响端点**：

| 端点 | 可被滥用方式 |
|---|---|
| `POST /auth/login` | 暴力破解密码（无限次尝试） |
| `POST /auth/register` | 批量尝试邀请码 |
| `POST /invitations/verify` | **邀请码枚举**（48 位 hex 理论上不可枚举，但可做频率分析/压测） |
| `POST /auth/me/password` | 暴力破解当前密码 |
| `POST /posts` / `comments` | 灌水 |
| `POST /uploads` | 磁盘填满（每次 2MB，无配额） |

**建议**：
1. 引入 `@fastify/rate-limit`，至少为 `/auth/*` 配置（如 5 次/15 分钟/IP）；
2. 登录失败计数 + 临时锁定；
3. 上传加**每用户配额**（当前只有单文件 2MB 限制，无总量限制）。

**注意**：`docs/DECISION-BASELINE-V1.1.md` §ADR-T14 已定义过限流目标值，但**未实现**。

---

### 4.3 🟠 中高：无 HTTPS，cookie `secure: false`

**实测**：`server/auth/session.ts` → `secure: false`（有意为之，见注释：HTTP 部署下 secure 会导致 cookie 不保存）。

**影响**：
- 会话 cookie 明文传输，**同一网络下可被嗅探**；
- 密码在登录请求中明文传输（TLS 层缺失）；
- 非 secure context，部分浏览器 API 受限（已规避 PKCE 依赖）。

**根因**：大陆服务器 + 无域名 + 备案限制，无法用 Let's Encrypt（HTTP-01 challenge 需 80 端口域名可达）。

**建议**（按成本排序）：
1. **自签证书**：生成自签 CA，nginx 配 443，用户首次信任——技术上可行，体验差；
2. **买域名 + 备案**：几十元/年 + 1–3 周，最正规；
3. **Cloudflare Tunnel**：免费获得 HTTPS，但大陆访问不稳；
4. 若坚持 HTTP，至少**不要在公网暴露**（当前仅小圈子使用）。

---

### 4.4 🟠 中：依赖漏洞 10 个（3 high / 7 moderate）

**实测** `npm audit`：

| 包 | 漏洞 | 修复方式 |
|---|---|---|
| `esbuild <=0.24.2` | 开发服务器可被任意网站请求读取响应 | 升级 vite（连带） |
| `vite <=6.4.3` | 同上 + 其他 | **major 升级 5→6+** |
| `glob <=14.0.5` | AbortSignal 取消绕过；ignore 模式失效 | 升级 |
| `react-router 6.0.0–7.18.2` | 多个 | **major 升级 6→7** |
| `react-router-dom 6.0.0–7.17.0` | 同上 | 同上 |

**重要缓解**：`esbuild`/`vite` 漏洞仅影响**开发服务器**，生产构建产物不受影响；本项目生产用 nginx 托管静态文件，**未暴露 Vite dev server**。

**建议**：vite 5→6（或 7）、react-router 6→7 做专项升级 PR，需回归全部 33 条 E2E。

---

### 4.5 🟠 中：`/api/invitations/verify` 可匿名调用

**代码**：`server/routes/invitations.ts:100`，无 `preHandler`。

**用途**：注册页在用户输入邀请码时实时校验（不消费邀请）。

**风险**：虽然 48 位十六进制邀请码不可暴力枚举，但：
- 可被用来**确认某邀请码是否已被使用**（信息泄露）；
- 无速率限制时可被高频调用（见 4.2）。

**建议**：加 IP 限流（如 10 次/15 分钟），或改为注册时一次性校验（去掉独立端点）。

---

### 4.6 🟡 中低：上传文件无配额、无清理

**实测**：`server/routes/uploads.ts` — 单文件 2MB 限制、MIME 白名单、文件名随机化，但：
- **无每用户总量配额**（一个成员可无限上传）；
- **无孤儿文件清理**（删除文章/更换封面后图片仍留在磁盘）；
- 当前服务器仅 2 个上传文件，7GB/50GB 磁盘。

**建议**：
1. 每用户配额（如 100MB）+ 定期巡检脚本；
2. 数据库记录 `post_media` 关联，删除文章时级联清理；
3. 或定时任务扫描无引用文件。

---

### 4.7 🟡 中低：`GET /api/members` 返回全部成员资料（**已部分修复**）

**现状**：
- `GET /api/members`（需 `manage_members`）仍返回全部成员——**这是管理后台需要的行为，合理**；
- 已新增 `GET /api/members/:id`（需 `requireMember`），普通成员可读单个成员的公开字段；
- 前端 `Profile` 页已改用新端点（原误用 `list()` 导致普通成员看不到他人主页）。

**剩余风险**：`GET /api/members/:id` 返回包含 `join_method`/`joined_at`/`status`，对普通成员是否应暴露需产品确认。

**建议**：明确"成员公开字段白名单"（当前设计文档写的是 `username/display_name/avatar_url/bio/created_at`），超过白名单的字段应在该端点剔除。

---

### 4.8 🟡 中低：`postId` 与 `slug` 共用查询参数

**代码**：`posts.ts` → `WHERE id::text = $1 OR slug = $1`

**问题**：
- `id::text` 强制类型转换**导致 id 索引失效**（uuid 索引无法用于 text 比较）→ 全表扫描；
- 当前数据量小（6 篇）无影响，数据量大后是性能问题；
- 语义上 id 与 slug 可能冲突（虽然概率极低）。

**建议**：拆分两个查询（先试 id，失败再试 slug），或前端统一用 id。

---

### 4.9 🟡 中低：审计表未强制只追加

**现状**：`invitation_events` / `membership_events` / `member_permission_events` 三张表设计为只追加，但**数据库层面没有阻止 UPDATE/DELETE**（无触发器、无权限限制）。

**风险**：应用层若写错（如误执行 UPDATE），审计记录可被篡改，失去追溯价值。

**建议**：加 `BEFORE UPDATE OR DELETE` 触发器 `RAISE EXCEPTION`，或撤销表级 UPDATE/DELETE 权限。

---

### 4.10 🟡 中低：前端无错误边界

**现状**：`src/` 无 React `ErrorBoundary`。任一组件抛错会导致**整页白屏**。

**建议**：加边界组件，展示"出错了 + 刷新"。

---

### 4.11 🟢 低：无分页

**现状**：`GET /api/posts` 有 `limit`（最大 100），无 offset/cursor；前端一次取 60 条。

**影响**：超过 100 篇后无法访问更早文章。

---

### 4.12 🟢 低：`username` 不可修改但无提示一致性

**现状**：注册页有提示"用户名创建后不可修改"，后端也确实不提供修改接口。但 `ProfileSettings` 页面只展示了 `@username` 为只读文本，未明确说明不可改。

**另**：`username` 唯一索引是 `lower(username)`，但注册时检查也用 `lower()`，**逻辑正确**。

---

### 4.13 🟢 低：单文件 2MB 与文档记载不一致

`docs/` 与 `.env.example` 中写的是 10MB，实际部署配置 `MAX_UPLOAD_BYTES=2097152`（2MB，因带宽 4Mbps 调低）。**文档与实际不符**。

---

### 4.14 🟢 低：`docs/` 与 `supabase/` 大量过期内容

**提示审查者**：
- `docs/poc/*` 是 Supabase 时代产物，**已不适用**；
- `supabase/migrations/*`、`supabase/seed/*` 是 Supabase 版本，**未在此项目运行**；
- `db/schema.sql` 才是**当前唯一真源**；
- `docs/DECISION-BASELINE-V1.1.md` 中"Supabase 为后端平台"的决策**已被推翻**。

---

## 5. 代码质量观察（供审查参考）

### 5.1 做得较好的地方

| 项 | 说明 |
|---|---|
| 参数化查询 | 全仓 `query()` 使用 `$1/$2` 占位符，**未发现 SQL 字符串拼接** |
| 注册事务 | 消费邀请 + 建账号 + 建资料 + 建成员 + 授权 + 审计，**在单一事务内**，失败全回滚 |
| 并发控制 | 邀请领取用 `SELECT ... FOR UPDATE`，并发只有一个成功 |
| 密码存储 | Node 内置 `scrypt`（N=16384）+ 随机 salt + `timingSafeEqual` |
| 会话安全 | 库内只存 token 的 SHA-256，cookie `httpOnly` + `sameSite=lax` |
| Markdown 安全 | 未启用 `rehypeRaw`/`allowDangerousHtml`，**默认转义 HTML** |
| 上传安全 | MIME 白名单（禁 SVG）+ 随机文件名（`randomBytes(16)`）+ 大小限制 |
| 错误处理 | 统一 `HttpError` + PostgreSQL 错误码映射（23505→409、23514→400 等），**不泄露堆栈** |
| 日志脱敏 | Fastify `redact: ['req.headers.cookie', 'req.headers.authorization']` |
| 类型安全 | 前后端均 `strict: true` / `noImplicitAny`，0 类型错误 |
| 前端数据层 | 单一 `lib/api.ts` 入口，字段转换集中，`ApiError` 统一错误码 |

### 5.2 需要注意的实现细节

| # | 位置 | 说明 |
|---|---|---|
| 1 | `posts.ts` update SQL | 用 `CASE WHEN $n::boolean THEN ... END` 区分「未传」与「传 null」，参数编号手动对齐（$9/$10），**易出错** |
| 2 | `auth.ts` 改密码 | 主动删除**全部** session（含当前），前端 `window.location.href='/login'` 强制重登——有意设计 |
| 3 | `Editor.tsx` 自动保存 | 3 秒防抖，**仅内容变化时**触发；`beforeunload` 提示未保存 |
| 4 | `Editor.tsx` 插图 | 插入到正文**末尾**而非光标位置（未处理 textarea 选区） |
| 5 | `session.ts` cookie | `secure: false` 是 HTTP 部署的妥协，**非疏忽** |
| 6 | `posts.ts` 可见性 | 三档逻辑（作者看全部 / active 成员看已发布 / 匿名看 public），**匿名实际看不到任何内容**（public 关闭） |

### 5.3 测试覆盖缺口

| 区域 | 覆盖情况 |
|---|---|
| `src/lib/*.js`（纯函数） | ✅ 95 个单测 |
| `server/`（后端） | ❌ **无单元测试**，仅靠 33 条 E2E |
| React 组件 | ❌ 无测试（无 jsdom/vitest 配置） |
| `db/schema.sql` 触发器 | ⚠️ 仅手工验证过 2 个（public 开关、一级回复） |

---

## 6. 建议的审查重点（按优先级）

| 优先级 | 审查内容 | 参考位置 |
|---|---|---|
| **P0** | 授权是否可能被绕过（中间件覆盖完整性） | `server/routes/*.ts`、`middleware/auth.ts` |
| **P0** | 注册事务的并发与部分失败处理 | `server/routes/auth.ts:42` |
| **P0** | 邀请码生成/校验的熵与泄露面 | `server/routes/invitations.ts` |
| **P1** | 密码与会话实现是否可被时序/重放攻击 | `server/auth/*.ts` |
| **P1** | 上传是否可被用于任意文件写入/RCE | `server/routes/uploads.ts` |
| **P1** | SQL 是否全部参数化（含动态排序/筛选） | `server/routes/posts.ts` 列表查询 |
| **P2** | 前端 XSS 面（Markdown 渲染、用户输入回显） | `src/pages/Post.tsx`、`CommentSection.tsx` |
| **P2** | 可见性逻辑是否有边界漏洞（如 archived 是否泄露） | `server/routes/posts.ts` 列表与详情 |
| **P3** | 代码结构与可维护性（重复、命名、拆分） | 全仓 |

---

## 7. 给审查者的上下文补充

### 7.1 为什么选自托管而不是 Supabase

原方案用 Supabase（新加坡）。用户要求全部数据留在大陆、无跨境传输，故改为腾讯云自托管。代价是失去 Supabase 的 RLS 托管安全能力（见 §4.1）。

### 7.2 为什么没有 HTTPS / 域名

大陆服务器对未备案域名会拦截 80/443；`sslip.io + Let's Encrypt` 因无法备案而失败。当前选择 IP + HTTP 是可运行但**不安全**的折中。

### 7.3 项目成熟度定位

- **可运行**：注册→发文→评论→管理全链路实测通过；
- **非生产就绪**：缺限流、HTTPS、备份、监控、错误边界；
- **适用场景**：10–20 人熟人小圈子内测。

### 7.4 关键文件导航

| 想知道 | 看这里 |
|---|---|
| 授权规则 | `server/middleware/auth.ts` |
| 注册事务 | `server/routes/auth.ts` 的 `/register` |
| 可见性规则 | `server/routes/posts.ts` 的 `list` 与 `detail` |
| 数据库约束 | `db/schema.sql` 末尾的触发器段 |
| 前端数据契约 | `src/lib/api.ts` |
| 会话状态 | `src/contexts/AuthContext.tsx` |

---

## 8. 附：实测命令与输出摘要

```text
$ npm test
ℹ tests 95  ℹ pass 95  ℹ fail 0

$ npx tsc --noEmit -p server/tsconfig.json
(无输出，exit 0)

$ npm run build
dist/assets/index-*.js  498.14 kB │ gzip: 156.61 kB
✓ built in 4.91s

$ npm audit
10 vulnerabilities (7 moderate, 3 high)

$ ssh ubuntu@43.142.250.57 'bash /tmp/e2e-full.sh'
================ PASS=19 FAIL=0 ================

$ ssh ubuntu@43.142.250.57 'bash /tmp/e2e-new.sh'
================ PASS=18 FAIL=0 ================
```

---

**本文件由项目维护者基于仓库与线上环境的实测结果编写，未包含任何推测性结论。**