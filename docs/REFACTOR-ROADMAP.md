# LiveBlog Sphere 重构实施路线图

- 版本：2.0.0
- 更新日期：2026-11-30
- 基线分支：`main`
- 当前基线提交：`4fbb0fda153eece963eb975773f7ac74f332357b`
- 目标：以邀请制熟人内容社区为方向，渐进式从本地演示数据演进为安全、可持续的多用户产品。

> 本路线图取代旧版中“普通 user 默认可直接发布”和“公开发布默认向访客开放”等未获批准的目标规则。旧版已完成的本地体验修复仍保留为历史事实，不作为新权限模型。

## 1. 当前代码基线

### 已实现（本地演示）

- React 18 + TypeScript + Vite + React Router。
- Repository 封装文章与用户数据；主数据源仍为浏览器 localStorage/sessionStorage。
- DEV 本地演示认证；固定验证码和演示管理员凭据仅用于 localhost。
- 文章、用户、分类、标签、评论、通知、消息等本地模型与页面已有部分实现。
- 文章收藏已有本地实现，但尚未云端化。

### 尚未实现/已知差异

- 没有正式 Supabase migrations；没有经过验证的云端业务 schema/RLS。
- `databaseSchema.ts`、`Post.ts`、`repositories/user/types.ts` 和 `integrations/supabase/types.ts` 之间存在重复与结构不一致。
- 用户身份、邀请、成员资格、独立发布权限尚未形成正式数据库实现。
- 当前帖子模型包含嵌套 comments、likes 数组、tags 数组；正式模型改用关系表。
- 当前 localStorage 不支持事务、并发控制、跨设备共享或生产安全授权。
- Supabase ref 存在冲突，登录方式和后端供应商未决；在核实前不得接入。

## 2. 已确认产品基线

1. 首期邀请制，邀请凭证单次使用，不开放自行注册。
2. 受邀成员验证加入后，默认授予独立的 `publish_posts` 权限。
3. 所有成员使用统一身份；作者是具有发布能力的成员，不是另一种互斥账号。
4. 后续开放自行注册时，新用户默认无发布权限；通过管理员审批或后续资格机制授予。
5. 已发布文章默认仅成员可见，公开发布默认关闭。
6. 收藏是私人关系，首期不增加点赞、关注和私信。

详细规则与决策状态见 [PRD](PRODUCT-REQUIREMENTS.md) 和 [ADR 台账](DECISION-LOG.md)。

## 3. 分阶段实施路线

| 阶段 | 目标 | 主要交付 | 当前状态 |
|---|---|---|---|
| Phase 0 | 产品与架构基线 | PRD、ADR、数据库关系模型、SQL 参考稿、开发任务依赖 | 本次文档已形成，等待后续评审/开发 |
| Phase 1 | 本地产品内核收敛 | 统一领域模型、显式 Repository 契约、受邀/成员/发布权限本地模拟、文章 members 默认规则 | NOT STARTED |
| Phase 2 | 后端与环境决策 | 核实 Supabase ref、登录方式、区域、后端方案和费用；完成目标用户网络 POC | BLOCKED（前置决策） |
| Phase 3 | PostgreSQL/Auth 安全基础 | 正式 migrations、profiles、invites、memberships、permissions、RLS、A/B 越权测试 | BLOCKED（Phase 2） |
| Phase 4 | 核心内容云端化 | posts、revisions、categories、tags、comments、favorites、Cloud Adapter | NOT STARTED（依赖 Phase 3） |
| Phase 5 | 邀请制小范围试用 | 管理员邀请、成员加入、文章发布/阅读/评论/收藏、备份与恢复演练 | NOT STARTED |
| Phase 6 | 运营与开放注册准备 | 注册策略评估、资格/任务机制、反滥用、发布授权流程 | DEFERRED（社区形成规模后） |
| Phase 7 | 稳定发布 | 监控、事故处理、导出、数据恢复、隐私和内容治理规则 | NOT STARTED |

## 4. 强制实施顺序

1. 先处理 Supabase 项目 ref 冲突和认证方式；不得以旧客户端配置代替负责人确认。
2. 在无云端依赖的前提下，先统一本地领域模型：`Profile`、`Membership`、`MemberPermission`、`Invitation`、`Post`、`Comment`、`Favorite`。
3. 以受信任流程实现 invitation-only：校验 token、验证身份、原子消费邀请、创建成员资格并默认授予 `publish_posts`。
4. 实现发布权限的授予/撤销和事件审计；写操作必须检查权限，不以按钮显隐作为授权。
5. 迁移到 PostgreSQL 前，确认项目环境；用版本化 migration 建表、启用 RLS、配置 grants 和 policies。
6. 完成成员 A/B、匿名、无发布权限、发布成员和管理员的正向/负向测试后，再切换 Cloud Adapter。
7. 先小范围邀请试用，不直接开放注册或公开文章。
8. 只有在运营需求明确后才启动公开注册和资格/成就机制；无需为了预留而现在建设复杂系统。

## 5. 当前明确禁止

- 禁止在未核实 ref 前对任一 Supabase 项目执行连接、迁移或 SQL 写入。
- 禁止公开注册、公开发布或匿名读取文章作为首期默认行为。
- 禁止把用户 metadata、localStorage 角色或前端路由守卫作为生产权限来源。
- 禁止将密码、关注者数组、点赞用户数组或整个评论列表继续作为正式数据库的嵌套字段。
- 禁止删除 `Heard`、音乐、微博或新闻相关代码，除非先完成使用链路盘点和负责人批准。
- 禁止为云端切换直接清空本地演示数据；必须先完成备份、预览、导入和核对。
- 禁止把未执行的测试、迁移或 POC 写成通过。

## 6. 复审补强门槛

进入数据库 migration 前，必须签署 ADR-P07/P08/P09/P10 和 ADR-T12；进入试用前必须完成 ADR-T13/T14 的存储和限流配置。旧路线和 CHANGELOG 已另存至 `docs/archive/`，新路线只作为当前执行顺序，不替代历史实施记录。

## 7. 入口任务

开发工作从 [IMPLEMENTATION-BACKLOG.md](IMPLEMENTATION-BACKLOG.md) 的 `BASE-01` 开始。所有任务初始状态为 `NOT STARTED` 或 `BLOCKED`，文档提交本身不代表任何业务功能已经开发。