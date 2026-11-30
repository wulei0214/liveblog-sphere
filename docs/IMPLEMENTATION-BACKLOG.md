# LiveBlog Sphere 后续开发任务清单

- 版本：1.1.0
- 日期：2026-11-30
- 依据：[PRD](PRODUCT-REQUIREMENTS.md)、[架构](ARCHITECTURE.md)、[数据库设计](DATABASE-DESIGN.md)、[ADR](DECISION-LOG.md)
- 当前状态：仅形成正式开发基线；以下开发任务尚未开始

## 0. 执行规则

- 每个任务按依赖顺序执行；未满足阻塞项不得进入云端写操作。
- 业务实现前先盘点当前 main，不得按文档中的目标结构盲目重写已有模块。
- 数据迁移必须可回滚、可重复验证；不覆盖原始 localStorage 数据。
- 每个权限功能必须至少包含允许用例和拒绝用例。
- 任何 SQL 设计都必须转换为版本化 migration，在隔离环境执行和验证；本仓库 `docs/sql/` 下的脚本不是 migration。

## 1.1 负责人/执行角色约定

为避免阻塞项无人推进，任务负责人先按角色分配（不虚构个人姓名和日历期限）：

- BASE-01、BASE-02：项目负责人签字；技术负责人提供证据。
- BASE-03：项目负责人 + 技术负责人。
- BASE-04：技术负责人。
- CORE/INV/MEMBER/PERM：应用技术负责人/开发。
- DB-01~DB-10：数据库负责人/后端开发；安全负责人专项审查 current_profile_id；测试负责人负责正反例。
- PILOT-01：项目负责人、技术负责人和隐私/法律顾问共同签署。
- 各任务在开发排期时补充实际承接人和目标日期；未有人员/资源承诺前，不填估算或虚构日期。

## 1. 阻塞性基线任务

| ID | 任务 | 交付 | 验收/阻塞 | 状态 |
|---|---|---|---|---|
| BASE-01 | 核实 Supabase 项目 ref | 项目归属、用途、区域、数据是否可丢弃/需保留的书面核查 | 必须解决 `wkywjpjfhpyxffsmmgka` 与 `ppdgfbixivvdpxjhfuva` 冲突；负责人签字前禁止连接/写入 | BLOCKED |
| BASE-02 | 确认认证方式 | 手机/邮箱/组合方案及账号恢复、验证码/邮件成本、安全限制 | 登录方式未批前不得实现生产 Auth | BLOCKED |
| BASE-03 | 确认后端和部署区域 | Supabase/其他候选比较、目标用户真实网络 POC、成本和备份恢复方案 | 没有服务器不是直接购买云资源的授权 | BLOCKED |
| BASE-04 | 盘点当前代码基线 | User/Post 类型、Repository、路由、实验功能、测试/CI 现状矩阵 | 以执行时最新 main 为准；记录实际 SHA | NOT STARTED |
| BASE-05 | 安全基线与滥用防护设计 | Threat Model、邀请/OTP/评论/收藏/管理员邀请速率限制配置 | 试用前完成限流、告警、敏感字段脱敏方案；见 SECURITY-THREAT-MODEL.md | NOT STARTED |

## 2. 本地领域模型与邀请制内核

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| CORE-01 | 统一领域模型 | Profile、Membership、Invitation、MemberPermission、Post、Comment、Favorite 类型 | 不再继续复制多套 User/Post 权威模型；DTO 与领域模型分离 | BASE-04 |
| CORE-02 | Repository 契约 | auth/member/invitation/post/comment/favorite 的显式接口 | 页面不直接读写 localStorage；本地适配器行为符合契约 | CORE-01 |
| INV-01 | 单次邀请生命周期 | 生成、摘要存储、过期、撤销、使用状态 | 不存明文 token；相同凭证并发只能一人成功；失效邀请不能入会 | CORE-01 |
| MEMBER-01 | 成员资格 | active/suspended/removed 与 join_method | 首期仅邀请加入；未入会用户不能访问 members 内容 | CORE-01, INV-01 |
| PERM-01 | 发布权限 | `publish_posts` 当前状态及权限事件 | 邀请加入默认授予；管理员可授权/撤销；无权限时所有写接口拒绝 | MEMBER-01 |
| PERM-02 | 未来注册模式兼容 | 注册模式和授权来源模型 | 当前模式 invite_only；未来 self_registration 用户默认无 publish_posts；只保留扩展点，不实现任务成就 | PERM-01 |

## 3. PostgreSQL/Supabase 数据库实施

> 只有 BASE-01/02/03 完成并经负责人批准后，才能开始下列任务。

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| DB-01 | 生成 migration | profiles（稳定业务 ID + auth_user_id 映射）、invitations、memberships、permissions、events、settings | migration 可在空白隔离项目按序执行；仅 profiles.auth_user_id 引用 auth.users，使用 ON DELETE SET NULL + 非 NULL 唯一索引 | BASE-01/02/03 |
| DB-02 | 核心内容表 | posts、post_revisions、categories、tags、post_tags、comments、favorites | 外键、唯一约束、删除行为与本设计一致 | DB-01 |
| DB-03 | 邀请领取事务 | 验证 Auth 主联系方式、解析/创建 profile、条件更新 invite、创建 membership、默认授予 publish_posts | 只接受 verified_primary_contact；HMAC 匹配；全流程事务原子；profile/auth 映射和权限审计一致；并发只有一个成功 | DB-01, INV-02 |
| DB-04 | RLS / grants | 每个暴露表的 RLS、最小 grants、current_profile_id() 身份桥接 | 全部业务策略使用 profile ID；A/B 用户隔离；无发布权不能写；profile 仅公开列可读、有限列可更新；匿名无业务访问 | DB-01/02/DB-09 |
| DB-05 | 数据库自动化测试 | 隔离 PostgreSQL RLS 集成测试、列权限交互测试及身份矩阵报告 | anon、无 membership、active reader、publisher、manage_members-only、suspended、removed、Owner 的正反向案例通过；E/F 对 INSERT post_revisions、INSERT post_tags、DELETE post_tags 均拒绝；恢复 active 后按权限恢复；验证 authenticated 可读取批准的 profiles 目录字段但无 directory_visible 列权限，且 RLS 引用该列时查询仍正常；不得以授予内部列权限绕过失败 | DB-03/04/DB-10 |
| DB-06 | 类型生成 | 数据库 schema 对应 TS types | `src/integrations/supabase/types.ts` 不再人工保留旧版结构；有生成记录 | DB-02/04 |
| DB-07 | 邀请事件审计 | invitation_events 与创建/领取/撤销事务联动 | 所有邀请状态变化追加审计；事件 actor/subject 使用 profile ID；事件不可由客户端 UPDATE/DELETE | DB-01/03 |
| DB-08 | 账号注销/外键策略实施 | 稳定 profile tombstone、Auth identity unlink、权限/成员撤销和注销事务 | 按已确认 ADR-P08 实施；先提交 profile tombstone + membership/permission 撤销事务，再调用 Auth Admin API；Auth API 失败可重试且业务访问持续拒绝；Auth 删除只令 auth_user_id=NULL；文章/评论/修订/审计仍引用 profile；匿名化字段与内容保留测试通过 | DB-01/02/04 |
| DB-09 | current_profile_id() 安全专项 | SECURITY DEFINER 函数、ACL、search_path、函数所有者与 RLS 调用审查 | 无参数；只映射当前 auth.uid()；SET search_path=''; 全对象 schema-qualified；REVOKE PUBLIC/anon；仅 GRANT authenticated；运行 Supabase Advisors；验证调用者只能得到自身 profile ID | DB-01 |
| DB-10 | profile 列级权限与目录投影 | Data API profile SELECT/UPDATE grants、RLS 与 directory_visible 同步 | authenticated 只能 SELECT 批准的公开字段；只能 UPDATE display_name/avatar_url/bio；不能读取/修改 auth_user_id、匿名化字段和 directory_visible；成员状态变更必须在同一事务同步投影 | DB-01/DB-04 |

## 3.1 Taxonomy 管理任务

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| TAX-01 | 分类/标签维护写入路径 | 受控 seed migrations；后续如需管理 UI，定义独立 `manage_taxonomy` 能力和受信任操作 | 普通成员只能读和关联现有 taxonomy；不得直接获得 categories/tags 表写权限；新增/改名/停用有审计和去重 | BASE-04、ADR-T12 |

## 4. 内容功能云端化

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| CONTENT-01 | 文章 CRUD 与可见性 | draft/published/archived，members 默认，public 关闭 | 读取列表/详情/搜索都执行同一权限；草稿仅 active 作者可见 | DB-02/04 |
| MEMBER-02 | 暂停/移除/恢复内容访问 | 成员状态变更、directory_visible 同步、历史文章与草稿访问策略 | 移除作者已发布文章仍对其他 active members 可见；作者失去成员区访问；草稿仅保留不开放；恢复 active 后本人文章/草稿/修订自动恢复；directory_visible 与 membership 状态事务一致 | DB-04, ADR-P07 |
| CONTENT-02 | 版本历史和自动保存 | revision 快照、恢复新版本、保存状态 | 不静默丢失草稿；修订恢复生成新版本；保留策略由审批确认 | CONTENT-01 |
| CONTENT-03 | 分类/标签 | categories/tags/post_tags | 不使用 tags 数组作为正式关系源 | DB-02 |
| COMMENT-01 | 评论与一级回复 | comments.parent_id | 回复属于同一 post；数据库/服务端阻止二级以上嵌套 | DB-02/04 |
| FAVORITE-01 | 收藏 | favorites 关联表 | user_id + post_id 唯一；仅本人读取；管理员无越权读权限 | DB-02/04 |
| UI-01 | 页面权限和反馈 | 创建/编辑入口、权限不足提示、成员可见提示 | UI 只是用户体验；接口/RLS 负责真实授权 | CONTENT-01, PERM-01 |

## 5. 迁移、试用与后续开放

| ID | 任务 | 交付 | 验收标准 | 依赖 |
|---|---|---|---|---|
| MIG-01 | 本地数据导出/备份 | 用户可下载本地 JSON/Markdown 备份 | 原始数据不被覆盖，能核对记录数 | CONTENT-01 |
| MIG-02 | 幂等导入 | 导入预览、去重、逐条错误报告、结果核对 | 重复执行不重复导入；失败可重试；成功前保留本地副本 | MIG-01 |
| PILOT-01 | 邀请制试用 | 有限成员真实网络试用与问题台账 | 成员读写隔离、备份恢复、邀请撤销、权限撤销、私有 Storage、速率限制、隐私告知/数据导出注销流程和 RLS 安全矩阵均通过；法律审查留档 | DB-05, CONTENT-01, COMMENT-01, FAVORITE-01, BASE-05 |
| OPEN-01 | 开放注册评估 | 新 PRD/ADR、反滥用和用户验证方案 | 负责人批准后方可开发；注册用户初始无 publish_posts | PILOT-01 |
| OPEN-02 | 发布资格/任务机制 | 资格条件、申请、人工审核、审计 | 资格规则有负责人批准；首版优先人工批准，不自动用积分决定 | OPEN-01 |

## 6. 开发交付模板

每个任务 PR 必须包含：需求/ADR 编号、执行前 main SHA、影响文件、数据库迁移号、数据回滚方案、RLS 权限矩阵、测试命令与真实输出、未完成事项、风险及本地复现步骤。没有真实运行的测试不能写通过。