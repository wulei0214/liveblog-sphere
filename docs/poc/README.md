# POC 执行包（第一梯队：C1-01 / C1-02 / C2-01）

- 状态：**执行包已就绪，等待 POC 项目创建授权落地**
- 更新：2026-12-07
- 依据：`docs/IMPLEMENTATION-BACKLOG.md` §1、`docs/DECISION-BASELINE-V1.1.md`、`docs/SECURITY-THREAT-MODEL.md`

## 0. 当前阻塞点（一句话）

创建 Supabase 项目需要 **你的 Supabase 账号身份**（Dashboard 登录，或 Personal Access Token）。
本机实测：无 `supabase` CLI、无 `SUPABASE_ACCESS_TOKEN`、无 `~/.supabase` 配置。
因此**云端项目创建与真实网络测试无法由 agent 代为完成**，以下两类内容已全部准备就绪：

| 可自动完成（已就绪） | 必须人工/外部完成 |
|---|---|
| POC migration DDL（`supabase/migrations/`） | 创建 Supabase 项目（新加坡优先） |
| POC 合成数据 seed（`supabase/seed/`） | 三运营商真实网络延迟实测 |
| C1-01 测试矩阵与证据模板 | OTP 邮件送达实测（QQ/163/126/Outlook/Gmail） |
| C1-02 PGroonga 语料/查询/评分表 | 微信 iOS/Android 内置浏览器 fragment 实测 |
| C2-01 数据流台账与审查问卷 | 法律顾问书面意见（C2 闸门） |

## 1. 解锁真实执行的最小条件（任选其一）

**方式 A：给我一个 Personal Access Token（推荐，可全自动）**

1. 登录 https://supabase.com/dashboard/account/tokens 新建 token；
2. 在你的终端设置环境变量（不要贴进对话）：
   ```powershell
   $env:SUPABASE_ACCESS_TOKEN = '<token>'
   ```
3. 告诉我「token 已设置」，我会执行：安装 CLI → `supabase link`/`db push` 到新建 POC 项目 → 灌 seed → 跑自检 → 保存证据。

**方式 B：你手动建项目，我接手**

1. 在 Dashboard 新建项目（建议区域：Singapore `ap-southeast-1`；东京 `ap-northeast-1` 作对照组）；
   - 项目名建议：`liveblog-poc-2026`；**只用合成数据**；
   - **禁止**复用历史 ref：`wkywjpjfhpyxffsmmgka`、`ppdgfbixivvdpxjhfuva`；
2. 把 **project ref** 给我，并设置 DB 密码环境变量：
   ```powershell
   $env:SUPABASE_PROJECT_REF = '<ref>'
   $env:SUPABASE_DB_PASSWORD = '<db password>'
   ```
3. 我执行 migration + seed + 自检（不触碰真实个人数据）。

## 2. 执行顺序（POC 项目就绪后）

```text
1) 记录基线：项目 ref / 区域 / PostgreSQL 版本 / 执行时间 / 执行人
2) 执行 migration 0001 → 保存输出
3) 运行 Supabase Advisors（Security + Performance）→ 保存输出
4) 灌入 seed/poc_synthetic_data.sql → 运行 §3 自检
5) 按 C1-01 执行包创建 Auth 用户并绑定 profiles.auth_user_id
6) 执行 C1-01 测试矩阵（自动项 agent 跑，网络/邮件/微信项人工跑并回填证据）
7) 执行 C1-02 PGroonga 包（扩展启用 + 语料 + 查询 + RLS 隔离）
8) C2-01 台账与问卷交法律顾问签署
9) 汇总结论 → 回填 BACKLOG 状态与 DECISION-LOG
```

**任一步失败即停止并记录证据，不得跳过或伪造结果。**

## 3. 文件索引

| 文件 | 用途 |
|---|---|
| **`POC-EXECUTION-2026-12-07.md`** | **首次真实执行记录**（migration/seed/PGroonga/RLS 矩阵全部实测值与未完成项） |
| `supabase/migrations/20261207000001_poc_identity_content_schema.sql` | POC 身份+内容 schema（**已在 POC 项目执行**） |
| `supabase/seed/poc_synthetic_data.sql` | 合成数据 seed（**已灌入 POC 项目**） |
| `docs/poc/poc-test-accounts.md` | Auth 用户创建与 profile 绑定清单 |
| `docs/poc/C1-01-execution-pack.md` | 区域/Auth/邮件/微信/Storage 测试矩阵与证据模板 |
| `docs/poc/C1-02-pgroonga-pack.md` | PGroonga 扩展/中文语料/查询质量/RLS 隔离 |
| `docs/poc/C2-01-compliance-pack.md` | 数据流台账、境外接收方、注销/匿名化、日志保留审查问卷 |

## 3.1 已完成 vs 未完成（2026-12-07 首批）

| 已完成（实测） | 未完成 |
|---|---|
| POC 项目创建（`tcldwpnusejqeqaypzoy`） | Advisors（API 403，需 Dashboard 手跑） |
| migration 执行（15 表 / 23 policy / 1071 列授权） | 三运营商网络延迟 + 东京对照 |
| 合成 seed + Auth 绑定 7/7 | OTP 邮件送达（QQ/163/126/Outlook/Gmail） |
| RLS 身份矩阵 36/36 | 微信 iOS/Android fragment |
| anon / Auth-only fail-closed | Storage 私有桶 + 签名 URL |
| PGroonga 3.2.5 启用 + 索引 + 中文检索 | C1-02 两人独立质量评分 |
| — | C2-01 法律顾问书面审查 |

## 4. 已完成的静态校验（2026-12-07 实测）

| 校验 | 方法 | 结果 |
|---|---|---|
| seed 列名与 migration 表定义一致性 | 脚本解析 migration 的 15 张表列定义，逐个比对 seed 的 69 个 INSERT 列 | **0 错误**（15 表 / 69 列全部匹配） |
| migration 与设计稿同步 | migration 由 `docs/sql/identity-content-schema-reference.sql` v1.2.0 生成，头部标注维护规则 | 已同步 |
| C2 合规自查 5.1–5.4 | 邮箱/手机号/凭据/敏感日志扫描 | 见 `C2-01-compliance-pack.md` §5 |

**尚未验证**（本机无 Docker/psql/Supabase CLI，无法执行）：
- migration 的 SQL 语法与执行结果；
- seed 的实际写入与自检计数；
- RLS/GRANT 的真实拦截行为；
- Advisors 输出。

以上必须等 POC 项目就绪后执行，**当前状态一律记为「未执行」，不得视为通过**。

## 5. 硬约束（重复强调，来自 BACKLOG §0）

- POC 只使用合成数据，不承载任何真实个人信息。
- 未获批准不得连接 Production，不得把 POC 结果当作生产验收。
- 本目录文档中的任何「期望结果」都是待验证假设，不是已验证结论；只有实际执行并保存输出才算通过。
