# LiveBlog Sphere

LiveBlog Sphere 正在从本地演示型博客演进为**熟人邀请制的内容社区**。核心场景是成员创作和发布文章、阅读交流、评论与收藏。

> **当前状态：本地演示版本，尚未接入正式云端业务数据库。** 固定验证码、演示管理员账号和浏览器本地数据只用于 localhost 体验；不得部署到公网或存放真实用户资料。本文档中的数据库 SQL 是设计参考稿，不是已执行的 Supabase migration。

## 产品规则（已确认）

- 首期仅通过邀请加入，不开放自行注册；每个邀请凭证单次使用。
- 通过邀请加入并完成验证的成员，默认获得创作和发布文章权限。
- 所有用户使用统一的社区成员身份；`publish_posts` 是独立权限，不设置互斥的读者账号和作者账号。
- 后续开放自行注册时，新注册用户默认可以阅读、评论和收藏，但不会自动获得发布权限；可通过管理员审批或未来发布资格机制获得。
- 文章默认仅有效社区成员可见；公开发布默认关闭。
- 收藏是私人关系，独立于点赞；首期不把点赞、关注、私信纳入核心范围。

## 当前技术与数据边界

- 前端：React 18、TypeScript、Vite、React Router、Tailwind CSS、shadcn/ui。
- 数据访问：现有 Repository 层；当前核心数据仍主要由 `localStorage` / `sessionStorage` 提供。
- Supabase SDK 和客户端代码已存在，但不代表正式认证、业务表、RLS 或云端数据迁移已完成。
- `supabase/` 当前只有 `config.toml`，仓库中尚无正式 migration。
- 两个历史 Supabase ref（`wkywjpjfhpyxffsmmgka`、`ppdgfbixivvdpxjhfuva`）均不用于新环境；V1.1 采用独立 POC 项目和独立 Production 项目。两个新项目尚未创建，禁止根据旧配置自动连接或写入。
- `package.json` 当前版本字段与文档中的 v0.3.2 记录不一致；该版本对齐任务不属于本次文档基线提交。

## 文档索引

| 文档 | 用途 |
|---|---|
| [产品需求基线](docs/PRODUCT-REQUIREMENTS.md) | 定位、首期范围、邀请加入、身份与权限、可见性及验收规则 |
| [技术架构](docs/ARCHITECTURE.md) | 当前实现、目标分层、数据边界和安全原则 |
| [数据库设计](docs/DATABASE-DESIGN.md) | 表结构、字段、关系、索引、事务流程和 RLS 设计 |
| [SQL 参考稿](docs/sql/identity-content-schema-reference.sql) | PostgreSQL/Supabase 初始关系模型的 DDL 与基础 RLS 示例；仅作设计参考 |
| [产品与技术决策台账](docs/DECISION-LOG.md) | 决策状态总账 |
| [V1.1 正式决策基线](docs/DECISION-BASELINE-V1.1.md) | 产品/架构决策、POC/法律门槛与实施顺序 |
| [后续开发任务清单](docs/IMPLEMENTATION-BACKLOG.md) | 后续开发顺序、依赖、验收和阻塞事项 |
| [基线盘点（BASE-04）](docs/BASELINE-INVENTORY.md) | main `bf041e1` 只读盘点：select 清查、路由、实验模块可达性、测试/CI、类型冲突 |
| [重构实施路线图](docs/REFACTOR-ROADMAP.md) | 分阶段实施边界 |
| [版本变更记录](docs/CHANGELOG.md) | 文档和工程变更记录 |
| [安全威胁模型](docs/SECURITY-THREAT-MODEL.md) | 资产、攻击者、信任边界、威胁场景和必须通过的安全验证 |
| [历史路线图归档](docs/archive/REFACTOR-ROADMAP-v1.0-2026-10-30.md) | 旧版实施路线与已完成任务记录（仅作历史查阅） |
| [历史变更记录归档](docs/archive/CHANGELOG-pre-2026-11-30.md) | PR #5 基线重写前的历史变更记录 |
| [本地演示登录说明](docs/LOCAL-DEMO-GUIDE.md) | 仅用于本地开发体验 |

## 开发与验证

```bash
npm ci
npm test
npm run build
npm run lint
npm run dev
```

Windows PowerShell 若执行策略拦截 `npm.ps1`，可使用 `npm.cmd`。

## 当前不得执行的操作

1. 不得根据文档中的候选 ref 自动连接或修改 Supabase 项目。
2. 不得将 SQL 参考稿直接粘贴到生产数据库执行；必须先确认项目、环境、迁移顺序并通过评审。
3. 不得把 `user_metadata`、浏览器 localStorage 的 `role` 或前端隐藏按钮作为生产授权依据。
4. 不得在开放注册前增加公开注册入口；不得把未来自注册用户自动赋予 `publish_posts`。
5. 不得把成员可见文章、草稿或私人收藏暴露到匿名 API、RSS、SEO 页面或缓存。
6. 不得为了迁移而直接删除现有本地演示数据或批量重写旧模型。
7. 登录、同步、导入、退出或账号切换不得自动清空/覆盖 localStorage。
8. POC 项目只使用合成数据，不承载真实个人信息；Production 必须在 C1/C2 后另行创建。

## 提交规范

采用 Conventional Commits。每次开发 PR 必须列明需求编号、修改文件、数据结构影响、实际测试命令及结果、权限负向用例、风险和未完成事项。未经负责人批准不得合并到 `main`。