# LiveBlog Sphere 技术架构说明

- 文档版本：2.3.0
- 更新日期：2026-12-07
- 产品方向：熟人邀请制内容社区
- 当前实现状态：本地演示版；云端认证、业务数据和 RLS 尚未完成

## 1. 架构现状（以 main 代码为准）

| 层 | 当前实现 | 说明 |
|---|---|---|
| UI | React 18 + TypeScript | 页面和组件 |
| 构建 | Vite 5 系列配置 | `package.json` 声明 `vite: ^5.4.1` |
| 路由 | React Router 6 | 已完成盘点（BASE-04）：15 条路由、0 个路由守卫、2 条死链，见 `docs/BASELINE-INVENTORY.md` 第 1 章 §2 |
| UI 组件 | Tailwind CSS、shadcn/ui、Radix | 当前 UI 基础 |
| 数据访问 | Repository + `src/lib/database.ts` | 主要通过 localStorage 读写 |
| 本地认证 | DEV 分支使用本地演示用户和 sessionStorage/localStorage | 固定验证码仅开发演示 |
| Supabase | SDK、client、AuthContext 生产分支和生成类型已存在 | 不代表后端已完成；当前没有正式 migration |

当前主分支基线：`4fbb0fda153eece963eb975773f7ac74f332357b`（2026-10-30）。这次变更只新增/修订文档，不代表业务代码已按本架构实现。

## 2. 已发现的数据模型问题

以下均为当前 main 的现状，不应误认为目标数据库结构：

1. `src/lib/databaseSchema.ts` 和 `src/repositories/user/types.ts` 的用户结构包含密码、`user/editor/admin` 角色、`following[]` / `followers[]` 等本地演示字段。
2. `src/models/Post.ts` 将作者对象、标签数组、点赞用户数组和评论数组嵌套在文章对象中；状态使用 `published/draft/scheduled`。
3. `src/integrations/supabase/types.ts` 又定义了 `profiles/posts/comments/categories/tags` 等另一套字段结构；`posts.likes`、`posts.tags`、`profiles.followers/following` 仍是数组型字段，`posts` 类型未完整描述与 `profiles` 的关系。
4. `src/lib/database.ts` 是 localStorage 表模拟，不具备数据库事务、跨设备共享、行级权限或并发控制。
5. `AuthContext.tsx` 在 DEV 使用本地认证，在非 DEV 分支读取 Supabase Auth 和 profiles；`phoneAuth.ts` 的固定验证码仅适用于本地演示，正式验证流程未完成。
6. `src/lib/data.ts` 是现有兼容聚合出口；在未盘点调用方前，不得将它视为重复数据源而直接删除。

后续应逐步建立唯一领域模型与持久化映射，禁止继续扩散重复的 Post/User 定义。

## 3. 目标分层

```text
React 页面 / 组件
        ↓
Feature hooks / application services
        ↓
Repository contracts（按业务动作定义）
        ↓
Data adapters
   ┌───────────────┬────────────────┐
   │ Local Demo    │ Cloud Adapter  │
   │ localStorage  │ PostgreSQL API │
   └───────────────┴────────────────┘
                          ↓
               Auth / PostgreSQL / Storage
```

原则：

- 页面和组件不得直接读写 localStorage，也不得直接散落 `supabase.from()`。
- 本地演示适配器与未来云端适配器实现同一组显式 Repository 契约；通过 createRepository(storage) 等显式依赖注入隔离存储。
- localStorage adapter 只验证领域状态、接口形状和 Repository 契约，不模拟或宣称邀请单次消费、并发安全、RLS/GRANT、跨用户隔离或成员暂停后的服务端封锁。
- 领域模型与数据库 Row/DTO 分开；字段命名转换集中在适配器。
- Supabase 已确定为首期目标平台；POC 与 Production 必须使用不同项目。项目尚未创建，区域/SMTP 等仍需 C1 POC。
- 本地数据迁移必须先备份、预览、幂等导入和核对，不得覆盖用户现有内容。

## 4. 已确认的身份与权限架构

### 4.1 统一成员身份与稳定业务主体（ADR-P08 已确认 B）

- Auth Provider 负责验证登录身份；Auth UUID 不是业务主键。
- `profiles.id` 是独立生成且长期稳定的业务主体 ID；`profiles.auth_user_id` 是可空的当前认证身份映射，使用 `ON DELETE SET NULL` 和非 NULL 部分唯一索引。
- `community_memberships`、`member_permissions`、文章/评论/修订/收藏和审计表统一引用 `profiles.id`；只有 `profiles.auth_user_id` 引用 `auth.users(id)`。
- Auth 用户注销/删除只解除认证映射；业务 profile 进入匿名化 tombstone，历史内容和审计归属保留。
- 新 Auth identity 重新绑定旧 profile 必须经过已验证身份和受信任恢复事务；客户端不能提交任意 profile_id。
- `profiles` 不保存手机号/邮箱；Data API 只授予批准的展示列，认证映射和匿名化内部列不可直接读取。
- 是否加入社区由 `community_memberships` 表达；所有加入者统一为 `member`。作者不是另一种身份，发布能力由 `publish_posts` 控制。

### 4.2 发布权限

- `publish_posts` 是独立权限，控制成员是否可以创建草稿、编辑自己的文章和发布文章。
- 首期受邀成员完成加入验证后，默认授予 `publish_posts`。
- 未来开放自行注册时，新注册成员默认不授予 `publish_posts`；可经管理员批准或后续发布资格机制授予。
- 管理员的成员管理权限与发布权限分离；管理员本身仍是社区成员。
- 任何授权、撤销必须经过受信任服务端/数据库流程，并记录授予来源、操作者、时间和原因。
- 前端角色字段、隐藏按钮和用户可编辑的 `user_metadata` 均不是安全边界。

首期能力至少包括独立的 `publish_posts`、`manage_members`、`moderate_content`；三者不自动继承。旧 `user/editor/admin` 角色不得直接映射为云端权限。

## 5. 目标数据域

详细字段与关系见 [数据库设计](DATABASE-DESIGN.md)，SQL 参考见 [SQL 设计稿](sql/identity-content-schema-reference.sql)。核心数据域包括：

- `profiles`：稳定业务主体与当前 Auth identity 的可空映射；Auth UUID 不再作为内容主键。
- `invitations`：一次性邀请 token 摘要、创建者、过期、领取与撤销记录。
- `community_memberships`：成员资格、加入方式和状态。
- `member_permissions` / `member_permission_events`：当前能力和不可覆盖的权限变更轨迹。
- `posts` / `post_revisions`：文章及版本快照。
- `categories` / `tags` / `post_tags`：分类和标签关系。
- `comments`：评论与首期一级回复。
- `favorites`：用户私有收藏，不与点赞混用。
- `community_settings`：注册模式和公开文章开关。

当前为单社区设计，不引入 `tenant_id` 或多租户抽象。

## 6. 内容可见性与安全边界

- 已发布文章默认 `members`，公开发布开关默认关闭。
- 草稿不因 `visibility` 字段而公开；草稿仅作者可见，正式管理访问规则另行批准。
- `public` 文章只有在后续明确启用公开发布、匿名 API 授权、RSS/SEO 和缓存规则后才能对外公开。
- 成员可见内容必须同时受应用路由、数据 API、RLS、搜索结果、图片资源、RSS 和缓存策略约束。
- 收藏列表仅本人可读；管理员默认不得读取成员私人收藏。
- 邀请明文 token 只在生成/发送时短暂出现；数据库只存 SHA-256 摘要，不记录到日志或分析系统。
- Supabase `service_role` 或任何可绕过 RLS 的密钥只能保存在受信任服务端，不得放入浏览器或提交到 Git。

### 6.1 受信任写入网关（Supabase 已选定；尚未实施）

跨表事务和高权限动作不能由浏览器直接写表，包括邀请生成/撤销/领取、成员状态变更、权限授予/撤销、community settings 和 taxonomy 管理。采用 Supabase Edge Functions + 受限 PostgreSQL transaction RPC：

- Edge Function 接收用户 JWT，验证会话和 actor；不能只信任请求体里的 actor_id/user_id。
- 所有管理动作必须从数据库当前权限记录检查 `manage_members` 等能力；不能信任 user_metadata 或前端角色。
- 事务 RPC 固定 `search_path`、使用 schema-qualified 对象、最小化 EXECUTE grants；若确需 SECURITY DEFINER，放入非暴露 schema 并进行单独审查。
- service-role/secret key 仅作为服务端 secret；如某个 gateway 使用它绕过 RLS，必须在服务端显式重新执行 actor 授权检查，并对每条路径做拒绝用例。
- 用户级内容 CRUD 仍应优先由 RLS + authenticated 用户 JWT 执行；不要让所有业务操作都绕过 RLS。

平台方向已确定，但项目、区域和 SMTP 尚未通过 C1/C2；本节是目标架构，不代表服务端逻辑已经部署。

### 6.2 速率限制与滥用防护

上线试用前必须在网关/Edge Function 层实现分级限流：

| 操作 | 维度 | 最低控制要求 |
|---|---|---|
| OTP 发送/验证 | IP、手机号/邮箱标识、设备/会话 | 发送频率、失败次数、冷却；配置 CAPTCHA/供应商能力 |
| 邀请验证/领取 | IP、已认证 user、token hash | 无效 token 失败限次、渐进退避、统一错误反馈 |
| 邀请创建 | 管理员 ID、社区 | 未使用邀请数量上限、创建频率、撤销能力 |
| 评论/收藏/资料修改 | user ID、IP | 频率/突发上限、重复请求幂等、异常告警 |

项目初始值：OTP 同邮箱间隔 60 秒、每小时最多 5 次；邀请有效期 7 天、每邀请人每天 5 张、未完成最多 20 张；文章每天 10 篇；评论每分钟 5 条且每天 100 条；图片每文件 10 MB、每成员每小时 20 个。所有值须在 C1 验证并与 Supabase Auth/SMTP 限制叠加。HTTP 429 应提供合理重试提示；日志不得出现明文邀请 token、手机号、邮箱或私密内容。

### 6.3 图片和文件访问

- 成员头像和 members-only 文章封面首期使用 private bucket。
- 对象路径按用户/文章归属组织；数据库只保存 object path。
- 下载前由 Storage RLS 或受信任网关检查 active membership 和对应文章可见性，返回短时 signed URL；普通图片默认 120 秒，敏感资源 60 秒，最长 120 秒。
- 禁止把成员内容图片放入公开 bucket、公开 CDN 或永久可复用 URL。
- 后续 public 文章要单独发布 public assets，并审查缓存、分享预览和搜索索引。

### 6.4 个人资料与隐私

- 成员目录白名单：username、display_name、avatar_url、bio、created_at；认证手机号/邮箱不存入 profiles。
- active members 可查看 active members 的公开资料；为历史文章署名可读取拥有已发布文章的作者最小资料。
- RLS 通过内部 `profiles.directory_visible` 投影判断目标成员是否 active；成员状态变更必须与该投影在同一受信任事务更新，避免 profile policy 读取受 RLS 限制的 membership 表造成递归或状态枚举。
- suspended 成员可读写自己的展示资料，但不能浏览其他成员目录；removed 成员不能更新资料；更新仅限 display_name/avatar_url/bio。
- 主动注销默认删除本人内容，可由用户主动选择对部分已发布内容做不可逆匿名保留；普通软删除 30 天不延迟个人信息删除请求。注销/匿名化和保留例外须法律顾问签署。
- 在试用前完成隐私告知、数据导出/注销说明、保留期限和安全事件联系流程。

## 7. Supabase 项目与环境隔离

- 两个历史 ref wkywjpjfhpyxffsmmgka、ppdgfbixivvdpxjhfuva 均不用于新 POC/Production 环境；其中 `ppdgfbixivvdpxjhfuva` 已暂停超 1 年、Dashboard 无法恢复。前端连接改为 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` 环境变量驱动（`src/integrations/supabase/client.ts`），未配置时回落本地地址且不连接任何云端项目；`supabase/config.toml` 的 `project_id` 为占位值，绑定 POC 时由 `supabase link` 写入。
- 先建立独立 POC 项目，以合成数据测试新加坡（首选）和东京（对照）；POC 通过 C1/C2 后另建独立 Production 项目。
- Supabase 项目创建后不能原地改变区域；改变区域必须迁移到新项目。
- 未获创建和连接授权前，不执行 supabase link、db pull、db push、migration 或 SQL 写入。
- 服务端密钥不得提交 Git；服务端 secret 与客户端 public key 分离管理。

## 8. 工程质量与迁移原则

- 所有云端 DDL 通过版本化 migration；禁止在生产控制台手工改表而不留迁移。
- 先在隔离环境执行 migration、检查 RLS/grants、生成 TypeScript types，再开发 Cloud Adapter。
- 新公开 schema 表必须启用 RLS；grant 和 policy 必须同时核对。
- UPDATE policy 同时包含 `USING` 与 `WITH CHECK`；每个用户可写表必须覆盖 A/B 越权测试。
- 不使用可由用户编辑的 `user_metadata` 进行授权。唯一获准设计例外是 `public.current_profile_id()`：无参数、仅映射当前 `auth.uid()`、`SECURITY DEFINER`、`SET search_path = ''`、所有对象 schema-qualified、REVOKE PUBLIC/anon 后仅 GRANT authenticated；必须专项安全评审并运行 Supabase Advisors。其他 SECURITY DEFINER 一律另行 ADR。
- 每个 PR 执行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`、`npm run lint`，报告真实结果；CI 对所有分支的 PR 触发（含叠层 PR），另加 push main 与手动触发。
- DB-10A 必须在 CORE-02 前全仓扫描 Supabase `.select('*')`，包括 AuthContext.tsx 三处已知调用（L41/L59/L103，BASE-04 盘点结论见 `docs/BASELINE-INVENTORY.md`），改为显式列白名单；DB-05 再以真实 PostgreSQL 验证 RLS 对无客户端列权限内部列的引用行为。
- PGroonga 是中文全文搜索首选，启用前验证扩展可用性、中文检索质量和 RLS 隔离。
- 本地数据迁移必须用户主动导出/预览/导入；任何登录、同步和账号切换不得自动清空或覆盖 localStorage。

## 9. 参考资料

- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase Securing the Data API](https://supabase.com/docs/guides/api/securing-your-api)
- [Supabase Auth User Management](https://supabase.com/docs/guides/auth/managing-user-data)