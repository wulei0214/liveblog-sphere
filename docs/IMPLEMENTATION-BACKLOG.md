# LiveBlog Sphere 后续开发任务清单

- 版本：1.3.0
- 日期：2026-12-07
- 依据：PRD、ARCHITECTURE、DATABASE-DESIGN、SECURITY-THREAT-MODEL、DECISION-LOG、DECISION-BASELINE-V1.1、BASELINE-INVENTORY（BASE-04 盘点）
- 状态：正式决策基线已形成；BASE-04 盘点已完成，其余实施任务尚未据此宣称完成

## 0. 强制执行规则

- 所有正式开发以执行时最新 main SHA 为基线；PR #5 完成验收并合并后，重新读取 main HEAD。
- PR 分支是交付渠道；main 是唯一正式、最新、完整开发基线。所有正式 PR 最终合并回 main。
- POC 与 Production 必须使用独立 Supabase 项目；POC 只使用合成数据。未获单独授权不得创建或连接云端项目。
- C1/C2、Production 项目/区域和法律闸门未满足前，不承载真实个人数据，不执行生产 migration。
- 本地 adapter 只能验证领域状态、Repository 接口和功能契约；不得模拟或宣称安全邀请消费、并发原子性、RLS、跨用户隔离或成员暂停后的服务端访问封锁。
- 每个权限功能必须包含允许和拒绝用例；未实际运行的测试不得标记通过。
- 数据迁移必须备份、预览、幂等、可重试；不得自动清空、覆盖或静默替换 localStorage。
- docs/sql 下文件是设计/验证参考，不是 migration；所有 DDL 必须转换为版本化 migration 并在隔离环境验证。
- 不虚构开发人员、工期或日历日期。

## 1. 基线、平台 POC 与治理

| ID | 任务 | 交付 | 验收/阻塞 | 状态 |
|---|---|---|---|---|
| BASE-01 | Supabase 项目治理 | 不使用两个历史 ref；POC/Production 项目隔离方案 | POC 创建须单独授权；Production 项目在 C1/C2 后另建 | DECIDED / POC_PENDING |
| BASE-02 | 认证方式 | 邮箱 OTP + 账号恢复配置 | 6 位、10 分钟；邮箱 60 秒间隔、应用层每小时最多 5 次；与 Auth/SMTP 限流叠加测试 | DECIDED / POC_PENDING |
| BASE-03 | 后端平台 | Supabase Auth/Postgres/Storage/Edge Functions + transaction RPC | C1 验证平台能力；C2 通过前不接真实个人数据 | DECIDED / POC_PENDING |
| BASE-04 | 当前代码基线盘点 | 盘点报告 `docs/BASELINE-INVENTORY.md`（select 清查、路由、实验模块可达性、测试/CI 矩阵、5 套类型冲突） | 已按 main SHA `bf041e1` 完成只读盘点；CORE-01 等下游任务以执行时 main SHA 复核后再动工 | DONE (2026-12-07) |
| BASE-05 | 安全基线和滥用防护 | 威胁模型、限流、日志脱敏、密钥/告警规则 | 应用、Auth、SMTP 限制联合验证 | NOT STARTED |
| C1-01 | 区域/Auth/邮件 POC | 新加坡优先、东京对照；大陆三运营商；OTP；Hook；微信 fragment/手动码；Storage | 独立 POC 项目、合成数据；测试可复现 | **IN_PROGRESS (2026-12-07)**：POC 项目 `liveblog-poc-2026`（ref `tcldwpnusejqeqaypzoy`）已建；migration 已执行（15 表/23 policy/1071 列授权）；合成 seed 已灌（8 profile + 7 Auth 绑定 + 6 文章 + 3 评论 + 2 收藏 + 4 邀请四态）；**RLS 身份矩阵 7 身份 × 36 用例全通过**；anon/Auth-only fail-closed 通过。未完成：Advisors（API 403 权限不足，需 Dashboard 手跑）、三运营商延迟、OTP 邮件送达、微信真机、Storage 签名 URL。证据：`docs/poc/POC-EXECUTION-2026-12-07.md` |
| C1-02 | PGroonga POC | 扩展可用性、中文/混合语料质量、索引更新和 RLS 搜索隔离报告 | 目标计划/区域支持；不得搜索泄露草稿/隐藏内容 | **IN_PROGRESS (2026-12-07)**：**PGroonga 可用**（3.2.5，已启用）+ TokenBigram 索引 + `EXPLAIN` 确认走索引；中文分词准确（「暂停作者」精确命中）；搜索不绕过 RLS（anon permission denied / Auth-only 0 行）。**无 zhparser / pg_jieba**。未完成：两人独立质量评分（需第二评审人）、细粒度语料 30 条。证据：`docs/poc/POC-EXECUTION-2026-12-07.md` §3-4 |
| C2-01 | 合规和数据治理审查 | 数据流、境外接收方、备份目的地、注销/匿名化、日志保留意见 | 法律顾问书面审查；真实个人数据前必须通过 | PACK_READY (2026-12-07)：`docs/poc/C2-01-compliance-pack.md`——10 类数据流台账（含 3 个待决策空白）、14 条审查问卷、签署回填区、工程衔接规则；仓库自查 5.1–5.4 已实测（无真实个人信息、无真实凭据、日志无敏感字段）。**阻塞：需法律顾问书面签署（agent 不可替代）** |

## 2. 本地领域模型与 Repository

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| CORE-01 | 统一领域模型 | Profile、Membership、Invitation、MemberPermission、Post、Comment、Favorite | 唯一领域定义；DTO/数据库 Row 分离；不删除未盘点调用方 | DONE (2026-12-07)：`src/domain/`（identity.ts / content.ts）+ 本地遗留 Row 映射器 `localRowMappers.js`；旧调用方未改动，领域模型尚无消费者（CORE-02 接入） |
| CORE-01A | Repository 依赖注入 | createPostRepository(storage) 等显式依赖 | Repository 不再直接捕获全局 localStorage；可注入隔离存储，不引入通用 ORM | DONE (2026-12-07)：`src/lib/storageStore.js` 提供 createStorageStore(storage) 注入式工厂；`lib/database.ts` 的 db.* 导出改为「默认全局实例」（工厂 + localStorage），15 处 `import * as db` 调用方行为不变；`postInitialization.ts` 的 localStorage 读取改为参数注入（默认全局）。显式 createPostRepository(storage) 工厂待 CORE-02 契约设计时落地 |
| DB-10A | 客户端列权限静态兼容性 | 全仓 Supabase .select('*') 清查和显式字段白名单 | AuthContext.tsx 三处已知调用（L41/L59/L103，BASE-04 盘点结论见 `docs/BASELINE-INVENTORY.md`）；所有受列级 GRANT 影响查询改为显式列；必须先于 CORE-02 | DONE (2026-12-07)：三处 `select('*')` 全部改为 `PROFILE_COLUMNS` 白名单（`id, username, display_name, avatar_url, bio, created_at`，与 DB-10B 列授权一致）；跨行全量复扫确认全仓仅剩 3 处 `.select(` 且均为白名单；白名单行经 `toAppUser` 映射回 camelCase AppUser，消费方零改动。生成类型过期（缺 display_name）暂以 unknown 断言绕过，DB-06 再彻底解决 |
| CORE-02 | Repository 契约 | auth/member/invitation/post/comment/favorite 显式接口、本地 adapter、contract tests | 各 adapter 实现同一契约；本地测试只证明接口/功能行为，不证明安全属性 | DONE (2026-12-07)：契约 `src/domain/contracts.ts`（Post/Comment/Favorite/Member/Invitation/Taxonomy 六接口 + RepositoryError/ErrorCode 统一错误模型）；本地 adapter `src/domain/localRepositories.ts`（createLocalRepositories({storage})，存储键 `lb2:` 前缀与旧演示数据隔离，复合键以 StoredRow 映射）；契约测试 `tests/repositoryContracts.test.js` 17 用例（权限行为均含允许+拒绝用例；邀请状态机含重复领取/撤销/过期/错 Hash 拒绝）。安全属性（并发原子性/RLS/服务端封锁）不在验证范围 |
| INV-01 | 邀请领域状态机 | pending/claimed/revoked/expired 状态表示和 Repository 契约 | 本地仅验证状态、输入输出、错误类型和可预测状态转换；不做客户端安全凭证，不模拟并发消费安全 | DONE (2026-12-07)：状态表示在 `src/domain/identity.ts`（InvitationStatus），推导与转换在 `stateMachines.ts`（deriveInvitationStatus 含过期派生、canTransitionInvitation 转换表）；契约行为（含终态拒绝/错 Hash/HMAC 清除）在 CORE-02 契约测试中验证 | CORE-01, CORE-02 |
| MEMBER-01 | 成员领域状态 | active/suspended/removed 与 join_method | 本地只验证类型与应用展示状态；不声称暂停/移除已封锁服务端访问 | DONE (2026-12-07)：类型在 `src/domain/identity.ts`（MembershipStatus/JoinMethod）；应用展示状态在 `stateMachines.ts`（memberDisplayCapabilities 按 §4.12 映射、canViewDirectoryEntry、中文文案表；未知状态 fail-closed） | CORE-01, CORE-02 |
| PERM-01 | 权限领域模型 | publish_posts、manage_members、moderate_content | 本地仅验证展示和应用层纯函数；真实授权依赖数据库 RLS/GRANT/可信端 | DONE (2026-12-07)：类型在 `src/domain/identity.ts`（PermissionCode/GrantSource）；应用层纯函数在 `stateMachines.ts`（derivePermissionBooleans 三项独立判定、canComposePost/canManageCommunity/canModerateContent 组合判定；manage_members 不继承其他能力） | CORE-01, CORE-02 |
| TAX-01 | 一级 taxonomy seed 策略 | 分类 seed、多标签引用和管理边界 | 首期一级分类；普通成员只读/关联现有 taxonomy；不开放客户端 taxonomy 写入 | CORE-01 |

## 3. PostgreSQL/Supabase 数据库与安全实施

> 只有 C1/C2 完成、Production 区域/项目获批后，才开始真实云端实施。初始 migration 与安全测试先在隔离数据库运行。

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| DB-01 | 核心身份 migration | profiles、invitations、memberships、permissions、events、settings | profiles.id 稳定；仅 profiles.auth_user_id 引用 auth.users，ON DELETE SET NULL；最小 grants | BASE-01/02/03, C1-01, C2-01 |
| DB-02 | 内容/媒体/治理表 | posts、revisions、categories、tags、post_tags、comments、favorites、post_media、moderation events/appeals | 一级分类；20 份修订；moderate_content；媒体/治理事件与审计关系完整 | DB-01 |
| DB-03 | 邀请领取事务 | 新 Auth 与已有 Auth 共用 claim transaction；移除成员重邀恢复 Profile | Hook 仅预检新用户；已有 Auth 路径不依赖 Hook；两者均校验当前会话、Auth 已验证邮箱、pending HMAC；Profile 映射无冲突；并发最多一个成功；Auth-only 用户无任何成员区访问 | DB-01 |
| DB-04 | RLS / GRANT | policies、最小 grants、current_profile_id | A/B 隔离；无 membership/Auth-only 拒绝；无发布权拒绝；moderate_content 独立授权；管理员不能读他人私人收藏 | DB-01/02 |
| DB-05 | 真实 PostgreSQL 集成测试 | RLS/GRANT/列权限/身份矩阵/并发报告 | 真实测试 directory_visible 无客户端列权限但被 policy 引用时能否运行；失败必须重设计，不能授予内部列；覆盖 anon、Auth-only、reader、publisher、manage_members-only、moderator、suspended、removed、Owner | DB-03/04 |
| DB-06 | 类型生成 | 目标 schema 对应 TypeScript types | 从已验证 schema 生成，记录生成工具/版本；不手工维持重复旧结构 | DB-02/04 |
| DB-07 | 邀请生命周期审计 | 创建/领取/撤销/过期/HMAC 轮换事件 | 不保存明文 token/contact；终态清除 HMAC；状态变化与审计同事务 | DB-01/03 |
| DB-08 | 注销删除/匿名保留 | 默认删除、可选匿名保留、Auth unlink、幂等重试 | 两种选择明示；法律审查通过；会话撤销和业务访问封锁先发生；匿名保留无回查映射 | DB-01/02/04, C2-01 |
| DB-09 | current_profile_id 专项 | SECURITY DEFINER owner/ACL/search_path/Advisors | 无参数，只映射当前 auth.uid；拒绝 PUBLIC/anon；仅 authenticated；真实正反测试通过 | DB-01/05 |
| DB-10B | 真实列级 GRANT | profiles 公开列 SELECT、有限列 UPDATE | 仅批准字段可读写；与 DB-10A 查询一致；禁止开放 directory_visible 等内部列 | DB-01/04/05 |
| DB-11 | Owner、moderation 和通知 | Owner Bootstrap/带外恢复手册、内容治理通知/申诉/outbox | Bootstrap 只执行一次；恢复演练；隐藏通知、理由、申诉和恢复审计完整且可重试 | DB-01/02/04 |
| STORAGE-01 | 私有对象存储 | private buckets、Storage RLS、post_media | 普通签名 URL 120 秒、敏感 60 秒，最长 120 秒；上传大小/MIME/归属校验 | DB-02/04, C1-01 |
| SEARCH-01 | PGroonga 生产接入 | extension migration、查询接口、索引 | C1-02 通过；搜索结果与 RLS 一致；草稿/隐藏内容不泄漏 | DB-02/04, C1-02 |

## 4. 内容功能云端化

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| CONTENT-01 | 文章 CRUD 与可见性 | draft/published/archived，members 默认 | 列表/详情/搜索共用权限；草稿仅作者可见 | DB-02/04/05 |
| MEMBER-02 | 暂停/移除/恢复 | Membership 状态、directory_visible、历史内容规则 | 移除作者已发布文章对其他 active members 保持可见；作者失去访问；恢复后本人访问恢复 | DB-04, ADR-P07 |
| CONTENT-02 | 修订/自动保存 | 最近 20 份历史快照、恢复新版本 | 超过 20 份清理最旧普通版本；恢复不覆盖旧快照 | CONTENT-01 |
| CONTENT-03 | 分类/标签 | 一级分类、多标签 | 不支持 category parent tree；标签用关系表 | DB-02, TAX-01 |
| CONTENT-04 | 内容治理 | hide/restore、通知作者、申诉 | moderator 独立权限；原因透明；申诉/恢复事件追加记录 | DB-02/11 |
| MEDIA-01 | 正文图片/封面 | 上传、引用、私有展示、外链处理 | 图片 10 MB；无任意外链自动加载；历史外链逐项确认，不做任意 URL 抓取 | STORAGE-01 |
| COMMENT-01 | 评论/一级回复 | comments.parent_id | 同文章、最多一级；限流与软删除策略正确 | DB-02/04 |
| FAVORITE-01 | 私人收藏 | favorites 关系表 | 仅本人读取；管理员无越权查询 | DB-02/04 |
| SEARCH-02 | 文章搜索 | PGroonga 标题/正文查询 | 只返回调用者可见文章；不泄露草稿/隐藏内容 | SEARCH-01 |
| UI-01 | 页面权限与反馈 | 登录、入会、权限不足、内容隐藏反馈 | UI 仅提示；API/RLS 负责安全授权 | CORE-02, CONTENT-01/04 |

## 5. 本地数据迁移、备份与试用

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| MIG-01 | 本地数据导出/备份 | 用户主动下载 JSON/Markdown | 每个浏览器环境独立导出；原始 localStorage 不自动清空/覆盖 | DONE (2026-12-07)：`src/lib/localExport.js`（mig.v1 格式，覆盖旧 8 表 + lb2:* 动态键；导出只读不改存储；损坏表标 `_malformed` 不静默丢弃）；UI 入口 `LocalMigrationDialog`（用户菜单「数据导出/导入」）。Markdown 导出未做（首期 JSON 已满足备份语义，如需再立任务） |
| MIG-02 | 幂等导入 | 预览、冲突报告、逐条错误、幂等导入 | 默认 draft；scheduled→draft 并保留原计划时间；失败可重试；保留原始副本 | DONE (2026-12-07)：`src/lib/localImport.js` 两阶段设计——`previewImport` 纯只读预览（新增/冲突/缺 id/损坏表逐表报告，损坏表阻止导入）+ `applyImport` 只写新增跳过冲突（写前自动备份 `mig:backup:*` 不覆盖已有备份；scheduled→draft 并在报告保留原计划时间；重跑幂等）；`restoreFromBackup` 撤销路径；端到端模拟（导出→新环境导入→幂等重导→恢复）与 14 个单元用例全过 | MIG-01, CONTENT-01 |
| MIG-03 | 历史外链图片清理 | Markdown 外链图片扫描与处理报告 | 每条由作者确认；不自动抓取任意 URL；迁移后不自动请求未知外链 | MIG-01 |
| BACKUP-01 | DB + Storage 双备份 | 每日 DB 逻辑备份与文件对象同步 | 加密、独立凭据、对象 path/size/hash 清单；目的地跨境合规已评估 | DB-02, STORAGE-01, C2-01 |
| BACKUP-02 | 联合恢复演练 | 实际恢复报告 | 数据库和 Storage 同一恢复点恢复；RPO/RTO 各不超过 24 小时实测；每季度演练、每月校验 | BACKUP-01 |
| PILOT-01 | 邀请制试用 | 有限成员真实网络试用 | C1/C2、DB-05、邮件运营、联合备份恢复、注销/申诉、隐私告知均通过并签署 | DB-05, CONTENT-01/04, BACKUP-02 |
| OPEN-01 | 开放注册评估 | 独立 PRD/ADR | 负责人另行批准；新用户默认没有 publish_posts | PILOT-01 |

## 6. 开发交付模板

每个任务 PR 必须包含：需求/ADR 编号、执行前 main SHA、影响文件、migration 编号、回滚方案、RLS 权限矩阵、真实测试命令与输出、CI 链接、未完成事项、风险和复现步骤。没有真实运行的测试不得写通过；文档/SQL 参考稿不得声称云端功能已完成。
