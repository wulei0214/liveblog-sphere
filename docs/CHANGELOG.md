# 变更记录

所有重要变更按版本和日期记录。文档基线更新不代表产品功能已在代码中实现。

## [Unreleased] - 2026-12-07

### POC 首次真实执行（C1-01 / C1-02 第一批）——项目 `tcldwpnusejqeqaypzoy`

- **migration 已执行**：`supabase db push` 成功应用 `20261207000001_poc_identity_content_schema.sql`；实测 **15 张表 / 15 张启用 RLS / 23 条 policy / 1071 条列级授权**；`current_profile_id` 为 SECURITY DEFINER + `search_path=""`；9 个触发器就位。
- **seed 已灌入**（合成数据）：8 个 profile、7 个合成 `auth.users` 绑定、6 篇文章、3 条评论、2 条收藏、4 个邀请（pending/claimed/revoked/expired 各一）。自检计数逐项与期望一致。
- **seed 修正 3 处真实约束冲突**：终态邀请须同时清 `bound_contact_type` + `bound_contact_hash`；过期邀请须 `created_at < expires_at`；`visibility='public'` 被触发器拒绝（**正面证据**，移除该 seed 行并记录为负向用例）。
- **RLS 身份矩阵 36/36 通过**：覆盖 owner / publisher / reader / manager / moderator / suspended / removed，允许与拒绝双用例均实测；含「manage_members 不继承 publish_posts」「suspended 有发布权但不得写作」「owner 不得读他人私人收藏」「内部列 `directory_visible`/`auth_user_id` 不可读」。
- **fail-closed 验证**：`anon` 全部 `permission denied`；无 profile 的 `authenticated` 全表 0 行、写入被 RLS 拒；对照超级用户可见数据，证明是拦截而非无数据。
- **C1-02 PGroonga 可用**：3.2.5 已启用，TokenBigram 标题+正文索引，`EXPLAIN` 确认 `Index Scan`；中文分词准确；搜索不绕过 RLS。
- **未完成（如实记账）**：Advisors（API 403 权限不足，需 Dashboard 手跑）、三运营商延迟、OTP 邮件送达、微信真机、Storage 签名 URL、C1-02 两人独立质量评分、C2 法律审查。
- 新增 `docs/poc/POC-EXECUTION-2026-12-07.md` 完整执行记录（含全部实测值、发现的偏差、复现命令）。

### 移除死项目硬编码，Supabase 连接改为环境变量

- `src/integrations/supabase/client.ts`：删除硬编码的已暂停项目 `ppdgfbixivvdpxjhfuva`（URL + anon key），改为 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` 环境变量驱动；未配置时回落 `http://127.0.0.1:54321` 并 `console.warn`，**不连接任何云端项目**（fail-loud 而非静默连错项目）。新增导出 `isSupabaseConfigured` 供 UI 提示。
- `supabase/config.toml`：`project_id` 由死 ref 改为占位 `REPLACE_WITH_POC_PROJECT_REF`，绑定 POC 时由 `supabase link` 写入。
- 新增 `.env.example`；**`.gitignore` 补上 `.env` / `.env.*`（此前并未忽略 `.env`，属真实隐患）**，保留 `!.env.example`。
- 实测验证（构建产物文本比对，两次构建）：
  - 配置态：`VITE_SUPABASE_URL`/`ANON_KEY` 均正确注入产物；
  - 未配置态：产物回落 `127.0.0.1:54321`，无上次配置残留、无死 ref；
  - 全仓扫描：代码/配置中无该 ref 的可执行引用（仅注释保留历史说明）；dev server 仍 HTTP 200。
- 文档同步：`BASELINE-INVENTORY.md` 的 ref 条目补记后续变更；`ARCHITECTURE.md` §1 补充环境变量驱动说明。
- 验证：`npm run typecheck`、`npm test` 78/78、`npm run build`、`npm run lint` 全过。

### 第一梯队 POC 执行包（C1-01 / C1-02 / C2-01）

- 新增 `supabase/migrations/20261207000001_poc_identity_content_schema.sql`：由设计稿 v1.2.0 转换的 POC migration（身份+内容 schema、RLS、列级 grants），头部标注**未执行**与维护规则（先改设计稿再同步 migration）。
- 新增 `supabase/seed/poc_synthetic_data.sql`：合成数据 seed，覆盖 9 类验证身份（owner/publisher/reader/manager/moderator/suspended/removed/anonymized/Auth-only）与文章/评论/收藏/邀请四态。
- 新增 `docs/poc/` 执行包：`README.md`（阻塞点与解锁步骤）、`C1-01-execution-pack.md`（区域/Auth/邮件/微信/Storage 矩阵，标注 [自动]/[人工]）、`C1-02-pgroonga-pack.md`（扩展前置检查、中文语料、9 条 RLS 搜索隔离用例、评分表）、`C2-01-compliance-pack.md`（数据流台账、14 条审查问卷、签署区）、`poc-test-accounts.md`（Auth 创建与 profile 绑定）。
- 实测：seed 列名与 migration 表定义交叉校验 **15 表 / 69 列 0 错误**；C2 自查 5.1–5.4 完成（无真实个人信息、无真实凭据、日志无敏感字段、.env 已忽略）。
- **未验证事项（如实声明）**：本机无 Docker/psql/Supabase CLI，migration 语法与执行、seed 实际写入、RLS 真实拦截、Advisors 均**未执行**；POC 项目创建需 Supabase 账号身份，agent 无法代办。
- BACKLOG 中 C1-01/C1-02/C2-01 状态更新为 `PACK_READY`，并写明各自阻塞点。

### CI 缺口修复（BASE-04 盘点结论 #7/#8 落实）

- `.github/workflows/ci.yml`：
  - PR 触发范围从仅 `branches: [main]` 扩大到 `branches: ["**"]`——所有分支的 PR（含叠层 PR）都跑 CI，不再存在无门禁合并路径；
  - 新增 `Typecheck (tsc --noEmit)` 门禁步骤——此前 vite build 不执行 tsc，类型错误（如 CORE-01 曾引入的 TS2749）只能靠本地手动发现。
- `package.json` 新增 `typecheck` 脚本，本地与 CI 共用同一命令。
- `ARCHITECTURE.md` §8 的 CI 步骤记载同步更新为五步。
- 验证：本地等效运行 `npm run typecheck` / `npm test`（78/78）/ `npm run build` / `npm run lint` 全部通过；CI 实际触发在推送后由 GitHub Actions 执行。

### MIG-01/MIG-02 本地数据导出与幂等导入 + 死代码清理

**死代码清理（ daring 突破，净删 1163 行，功能零破坏）**
- 删除 0 引用死文件：`NewsSlider`、`MusicEmbed`（BASE-04 盘点的死组件）、`auth/LoginForm` + `auth/RegisterForm`（无任何路由/页面挂载）、`lib/statistics.ts`（0 引用）、`lib/auth.ts`（唯一消费者是已删的 LoginForm）；`databaseSchema.ts` 的 9 个僵尸类型接口删除，仅保留 17 处调用的 `Tables` 枚举；`weiboService` import 路径修正。逐项引用扫描 + test/build/lint/tsc 四道门禁确认零破坏。
- 记忆目录（.deepseek-harness/.memsearch）移出版本库并加入 .gitignore。

**MIG-01 本地数据导出**
- 新增 `src/lib/localExport.js`：mig.v1 格式导出（旧 8 表 + `lb2:*` 动态发现），只读不改存储，损坏表原样标记不静默丢弃；`downloadExport` 触发浏览器下载。
- UI：`LocalMigrationDialog`（用户菜单「数据导出 / 导入」入口）。

**MIG-02 幂等导入**
- 新增 `src/lib/localImport.js` 两阶段导入：`previewImport` 纯只读预览（逐表新增/冲突/缺 id/损坏报告，损坏表阻止导入）→ `applyImport` 只写新增跳过冲突（写前自动备份且不覆盖既有备份；scheduled→draft 并保留原计划时间于报告；重跑幂等，第二次全跳过内容不变）；`restoreFromBackup` 一键撤销。
- 对话框含预览报告、scheduled 提醒、备份恢复按钮；导入后刷新页面重新加载。
- 验证：`npm test` 78/78（64 旧 + 14 新迁移用例）、build、lint、`tsc --noEmit` 全过；端到端模拟（导出→新环境导入→幂等重导→备份恢复）实测通过。

### INV-01 / MEMBER-01 / PERM-01 领域状态机深化

- 新增 `src/domain/stateMachines.ts`：三项任务的纯函数层，衔接 CORE-01 状态表示与 CORE-02 契约：
  - INV-01：`deriveInvitationStatus`（revoked/expired 标记 > claimed > 过期时间派生 expired > pending 的互斥优先级）、`canTransitionInvitation`（pending 可达三终态，终态不可再转换）、中文文案表；
  - MEMBER-01：`memberDisplayCapabilities`（active 全开 / suspended 仅保留本人资料更新 / removed 全关，未知状态 fail-closed）、`canViewDirectoryEntry`（仅 active 观察者 + 目标投影可见）、成员与加入方式文案表；
  - PERM-01：`derivePermissionBooleans`（三项能力独立判定，isActive=false 或撤销时间已到不生效）、`canComposePost` / `canManageCommunity` / `canModerateContent` 组合判定（manage_members 不继承写作与治理能力，落实 §4.5 权限不继承）。
- 全部为无副作用纯函数：UI 层据此决定界面呈现；真实授权仍是服务端职责，已在文件头声明。
- 新增 `tests/stateMachines.test.js`：16 个用例（状态推导互斥优先级、转换表正反例、展示能力边界、权限独立性与组合判定）。
- 验证：`npm test` 64/64（48 旧 + 16 新）、`npm run build`、`npm run lint`、`tsc --noEmit` 全部通过。

### CORE-02 Repository 契约与本地 adapter

- 新增 `src/domain/contracts.ts`：六个显式契约接口（PostRepository / CommentRepository / FavoriteRepository / MemberRepository / InvitationRepository / TaxonomyRepository）+ `RepositoryBundle` 聚合；统一错误模型 `RepositoryError` + `ErrorCode`（not_found/unauthenticated/forbidden/validation/conflict/store_unavailable）；输入 DTO（CreatePostInput 等）与领域类型分离，创建/更新只暴露允许字段。
- 新增 `src/domain/localRepositories.ts`：`createLocalRepositories({storage, idFactory})` 本地 adapter 实现全部契约——可注入隔离存储与确定性 ID 生成器；存储键 `lb2:` 前缀与旧演示数据隔离；Membership/MemberPermission/Favorite 的复合/自然键以 `StoredRow<T>` 映射为存储 id，不污染领域模型。
- 契约实现要点：posts 软删除后 getById/list 不可见；comments 一级回复限制（二级回复拒绝、跨文章父评论拒绝）；favorites 添加幂等；invitations 完整状态机（pending→claimed/revoked，过期时间校验，tokenHash 64 位十六进制与唯一性，终态清除联系方式 HMAC，领取副作用=建 Profile+Membership+授予 publish_posts）；members 只允许更新本人资料。
- 新增 `tests/repositoryContracts.test.js`：17 个契约用例，权限相关行为均覆盖允许+拒绝双用例；全部跑在内存隔离存储上，不触碰全局 localStorage。
- 安全边界（如实声明）：本地 adapter 只验证接口/功能行为；并发原子性、RLS、跨用户隔离、服务端访问封锁不在验证范围，真实授权依赖 Phase D 数据库实施。
- 验证：`npm test` 48/48（31 旧 + 17 新）、`npm run build`、`npm run lint`、`tsc --noEmit` 全部通过。

### DB-10A 客户端列权限静态兼容性

- `src/contexts/AuthContext.tsx` 三处 `select('*')`（登录态变更 / 首屏 / 手动刷新）全部改为显式列白名单 `PROFILE_COLUMNS = 'id, username, display_name, avatar_url, bio, created_at'`，与 `docs/sql/identity-content-schema-reference.sql` 的 profiles 列级授权（DB-10B）完全一致；内部列 `auth_user_id`/`is_anonymized`/`anonymized_at`/`directory_visible`/`updated_at`/`phone` 不再进入客户端查询。
- 白名单行（snake_case）经 `toAppUser` 纯函数映射回 camelCase `AppUser`，全部消费方零改动；查询错误改为显式抛出，不再静默吞掉。
- 跨行全量复扫：`src/` 下 `.select(` 调用恰为 3 处，全部使用白名单，无 `select('*')` 残留。
- 已知问题：仓库内 Supabase 生成类型仍是旧 schema（无 `display_name`/`avatar_url`），tsc 会把白名单列误报为 SelectQueryError；暂以 `unknown` 断言绕过并注明，DB-06 类型再生成时彻底解决。
- 验证：`npm test` 31/31、`npm run build`、`npm run lint`、`tsc --noEmit` 全部通过。

### CORE-01A Repository 依赖注入

- 新增 `src/lib/storageStore.js`：`createStorageStore(storage)` 注入式存储工厂，返回与 `db.*` 等价的方法集，全部读写走注入的 localStorage 兼容存储；可注入内存隔离存储做测试，不引入通用 ORM。
- `src/lib/database.ts` 重构为「默认全局存储实例」：模块内不再直接调用 localStorage，全部委托工厂创建的全局实例；方法签名、存储键名与 JSON 序列化格式不变，15 处 `import * as db` 调用方无需改动。
- `src/repositories/postInitialization.ts` 的 localStorage 直读（样例初始化 + 损坏备份）改为参数注入，默认回落全局 localStorage。
- 领域枚举修正：`src/domain/identity.ts`、`content.ts` 的状态枚举补 `as const` 与 `*Value` 类型别名，修复 `tsc --noEmit` 下 TS2749 错误（此前 vite build 不执行 tsc，CI 亦无 tsc 步骤，故未暴露）。
- 新增 `tests/storageStore.test.js`：6 个用例（工厂参数校验、CRUD 行为、隔离存储互不串扰、损坏 JSON 容错、无 id 拒写）。
- 验证：`npm test` 31/31、`npm run build`、`npm run lint`、`tsc --noEmit` 全部通过。

### CORE-01 统一领域模型

- 新增 `src/domain/identity.ts`：Profile、Membership、MemberPermission、Invitation 领域类型与状态枚举（MembershipStatus、JoinMethod、PermissionCode、GrantSource、InvitationStatus、BindingMode），依据 `DATABASE-DESIGN.md` §4.1-4.5 V1.1 目标模型；不含 password/role/联系方式等废弃字段。
- 新增 `src/domain/content.ts`：Post（authorId 单列、slug/visibility/publishedAt/deletedAt、contentMarkdown 唯一正文真源、draft/published/archived 无 scheduled）、Comment（独立表形态，parentId 一级回复）、Favorite、Tag、PostTagLink、Category（无 parent_id）。
- 新增 `src/domain/localRowMappers.js`：本地遗留 Row → 领域模型纯函数映射器，落实 V1.1 迁移映射规则——嵌套 author → authorId、scheduled → draft（不自动转 published）、password/role/email/phone/birthDate/following/likes/comments 等废弃字段丢弃并输出 droppedFields 清单；点赞数组仅映射为收藏预览，不写入 favorites。
- 新增 `tests/domainRowMappers.test.js`：12 个用例覆盖映射、降级、缺作者抛错、非数组容错与展示角色推导。
- 不改动任何现有调用方：旧类型（`models/Post.ts`、`repositories/user/types.ts` 等）保持原状，领域模型尚无消费者，接入在 CORE-02 Repository 契约中完成。
- 验证：`npm test` 25/25（13 旧 + 12 新）、`npm run build`、`npm run lint` 通过。

### BASE-04 基线盘点正式化

- 新增 `docs/BASELINE-INVENTORY.md`：BASE-04 基线盘点交付物，基于 main `bf041e1` 的只读盘点，合并运行时盘点与类型定义盘点两部分。
- 关键修正：全仓 Supabase `.select('*')` 实际为 **3 处**（`AuthContext.tsx` L41/L59/L103），此前 V1.1 文档记载「两处」（L41/L103）漏记了首屏路径 L59；`ARCHITECTURE.md`、`IMPLEMENTATION-BACKLOG.md`、`REFACTOR-ROADMAP.md` 三处记载已同步修正，避免 DB-10A 验收标准漏改一处。
- 盘点其他结论：15 条路由全部无守卫、2 条死链；`MusicLoginQQ` 无任何入向链接但 URL 匿名直访可达且收集 QQ 密码；`NewsSlider`/`MusicEmbed` 为 0 引用死组件；测试 13/13 通过但权限逻辑覆盖为 0；CI 仅对 base=main 的 PR 触发；5 套类型定义互不约束、生产链路 `role` 恒 undefined。
- `IMPLEMENTATION-BACKLOG.md` 中 BASE-04 状态更新为 DONE (2026-12-07)；文档版本升级：BACKLOG 1.3.0、ARCHITECTURE 2.3.0。
- 本次仅修改文档，未修改业务代码、未连接云端项目。

## [Unreleased] - 2026-12-02

### 安全基线修复（依赖与开发服务器）
修复开发服务器的对外暴露面，并清理可自动修复的依赖漏洞。本次不涉及业务代码。

- `vite.config.ts`：开发服务器由 `host: "::"`（监听全部网络接口）改为默认仅监听本机回环 `localhost`；确需同局域网联调时可设 `VITE_DEV_HOST=0.0.0.0` 显式开启。
- `vite.config.ts`：新增 `server.fs` 白名单（`allow`）与黑名单（`deny`），显式排除 `.git`、`.env*` 与私钥文件。
- Vite 由 `5.4.10` 升级至 `5.4.21`，修复 `server.fs.deny` 在 Windows 下被绕过、可通过 `/.git/config` 读取仓库元数据的路径穿越问题。
- `typescript-eslint` 由 `8.11.0` 升级至 `8.74.0`，修复其在 ESLint 9.39.5 下加载 `no-unused-expressions` 规则抛错导致 lint 崩溃的问题。
- 验证：`npm audit` 漏洞由 32 个（1 critical / 18 high / 9 moderate / 4 low）降至 10 个（0 critical / 3 high / 7 moderate）；实测 `/.git/config`、`/.git/HEAD`、`/../../.git/config` 均返回 403，8080 端口仅绑定 `::1`；`npm test` 13/13、`npm run build`、`npm run lint`、`tsc --noEmit` 全部通过。
- 剩余 `vite` 5→8、`react-router-dom` 6→7、`zod` 3→4 的 high 级漏洞均需 major 升级，留待开发阶段处理。

### 架构图与文档可视化
- 新增 `docs/diagrams/`，基于决策基线 V1.1（提交 `92f9282`）产出五张自包含交互式架构图：系统架构、流程图、时序图、数据流图、生命周期图。
- 每张图附带可复现的 `.json` 源文件与 `README.md` 索引导读；五图均通过 validate/deliver/check/browser-check 四项自动门禁。
- 图中标注源码证据并明确说明「描述目标设计、非已实现状态」，避免被误读为安全能力已实测。
- `.archify/` 生成工作目录与中间回执加入 `.gitignore`，仅成品 HTML 与源 JSON 入库。

### 文档与产品决策
- 新增 `DECISION-BASELINE-V1.1.md`，集中记录 2026-12-02 产品/架构决策、POC/法律门槛和实施顺序。
- 确认 Supabase + 邮箱 OTP 方向；两个历史 ref 均不用于新环境，POC/Production 项目强制分离；新加坡优先 POC、东京对照。
- 补齐已有 Auth 用户邀请领取、Owner Bootstrap/带外恢复、moderate_content、注销删除/匿名保留、短期邀请 HMAC、一级分类、20 份修订、30 天软删除、PGroonga、私有媒体、双备份和跨境年度台账规则。
- 将 DB-10A `.select('*')` 静态兼容性检查前移到 CORE-02 前；DB-05 仍要求真实 PostgreSQL 内部列权限/RLS 验证。
- 将区域/邮件 POC C1 前置；合规审查 C2 与本地开发并行；本地 adapter 不得宣称安全邀请或权限模拟。
- 将产品方向收敛为熟人邀请制内容社区。
- 确认首期单次邀请、不开放自行注册；受邀加入的有效成员默认获得独立 `publish_posts` 权限。
- 确认成员统一身份；未来开放自行注册时，新成员默认没有发布权限，需要管理员审批或后续经批准的发布资格机制。
- 确认已发布文章默认仅成员可见，公开发布默认关闭。
- 新增 PostgreSQL/Supabase 关系模型、表关系、索引、邀请领取事务、权限审计和 RLS 参考 SQL 文档。
- 记录仓库中的 Supabase project ref 冲突、旧数据模型重复以及当前没有正式 migration 的事实。
- 本次仅修改文档；没有修改业务代码、执行数据库迁移、连接云端项目或运行产品测试。
- 根据 PR #5 复审意见补充账号注销/FK 阻塞、成员移除后的内容处置、邀请码事件审计、受信任写入网关、速率限制、Storage 访问控制、profile 隐私与威胁模型。
- 负责人确认 ADR-P07/P08/P09/P10 与 ADR-T12：采用稳定 profiles.id、可空唯一 auth_user_id、Auth 删除 SET NULL、业务/审计 FK 指向 profiles、current_profile_id() 安全桥接、邀请绑定已验证主联系方式及 HMAC 摘要。
- 同步修订 DATABASE-DESIGN、PRD、ARCHITECTURE、SECURITY-THREAT-MODEL、IMPLEMENTATION-BACKLOG 和两份 SQL 参考稿；新增 Auth/profile 映射、注销 tombstone、重绑安全、成员恢复访问和列级 grants 的验证要求。
- 为避免 profiles RLS 查询 membership 状态产生递归，增加内部 directory_visible 投影；成员状态与该投影必须在同一受信任事务更新，并加入一致性验证。
- 修复 SQL 参考中的回收站作者读取、公开文章评论/收藏一致性、community_settings 更新时间触发器以及 invitation 验证查询的 NULL 比较问题。
- 将已被新路线取代的旧路线图和历史变更记录另存归档，避免基线重写丢失可发现的历史说明。

## v0.3.2 - 2026-10-30（仓库记录）

- 修复 TypeScript ESLint 历史错误与 Fast Refresh 警告。
- 仓库历史记录称 13 项测试、生产构建与 ESLint 通过；请以对应 CI 记录为准。

## v0.3.1 - 2026-10-30（仓库记录）

- 首页筛选交互与稳定性修复。
- 增加本地文章收藏操作。
- 改进后台文章表格管理。

## v0.3.0 - 2026-10-30（仓库记录）

- 增加本地演示登录和管理员工作区。
- 修复文章初始化覆盖已有文章的问题。
- 增加架构、重构路线图、本地演示指南和相关需求文档。

> 备注：`package.json` 的版本字段与文档历史版本存在不一致，需在单独的版本治理任务中核对，不能从本变更推断其已修复。

## V1.1 交付状态

本次是文档和 SQL 设计参考稿更新，不包含业务代码、真实 Supabase 项目创建、正式 migration 或真实 PostgreSQL 安全测试。所有 POC、法律签署和功能实现状态以 IMPLEMENTATION-BACKLOG 为准。
