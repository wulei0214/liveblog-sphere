# LiveBlog Sphere 产品与技术决策台账（ADR）

- 版本：1.1.0
- 日期：2026-11-30
- 状态：核心产品决策已确认；技术平台及部分细节待决策

状态约定：`ACCEPTED` 已确认；`PROPOSED` 待负责人确认；`DEFERRED` 延后；`BLOCKED` 前置条件未满足。

## 1. 已确认决策

| ADR | 决策 | 当前结论 | 状态 |
|---|---|---|---|
| ADR-P01 | 文章默认可见范围 | 已发布文章默认 `members`；公开发布默认关闭；草稿仅作者可见 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P02 | 首期成员加入方式 | 仅邀请加入；单次使用邀请；首期不开放自行注册 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P02-A | 未来自行注册 | 后续阶段可以开放注册；注册成功不自动获得发布权限；需管理员审批或未来经批准的资格机制 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P03 | 统一身份 | 所有加入者统一为社区成员；不建立读者/作者两套互斥账号 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P03-A | 发布权限 | `publish_posts` 与成员身份分离；首期受邀成员默认授予；未来自注册用户默认不授予 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P03-B | 发布权限授予方式 | 管理员可授予/撤销；未来可增加发布资格申请/任务判断；首期不做复杂积分成就体系 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P04 | 作者直接发布 | 有 `publish_posts` 的成员可以直接发布自己的文章，不要求每篇先由编辑审批 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P05 | 收藏 | 收藏是独立于点赞的私人关系；首期保留收藏、不开发点赞 | <badge>ACCEPTED · 2026-11-30</badge> |
| ADR-P06 | Live 范围 | Live 指 L1 近实时刷新；不做 SSE/WebSocket 或事件直播流 | <badge>ACCEPTED · 前序确认</badge> |
| ADR-P07 | 成员暂停/移除后的历史内容 | 建议保留既有已发布文章对其他 active members 可见，保持原 visibility；移除成员失去成员区访问；内容下架走独立治理流程 | <badge>PROPOSED</badge> |
| ADR-P08 | 账号注销与 Auth 删除 | 现有 RESTRICT FK 阻止物理删除 Auth 用户；建议业务 profile 独立于 Auth identity，以匿名化 tombstone 保留必要内容归属；需负责人/法律审查 | <badge>PROPOSED · P0 schema gate</badge> |
| ADR-P09 | 成员目录可见性 | 建议仅 active members 查看 active members 的公开资料字段；认证手机号/邮箱不进入 profile、不向普通管理者暴露 | <badge>PROPOSED</badge> |
| ADR-P10 | 邀请绑定与投递 | 建议邀请绑定受邀人的已验证邮箱/手机号；若使用不绑定的 bearer link，必须警示转发风险并采用安全链接投递。依赖 ADR-T03 登录方式 | <badge>PROPOSED</badge> |
| ADR-P11 | 用户名改名与重用 | 建议保留旧用户名历史映射并设冷却期，防止熟人社区中的身份冒充；冷却期限待确认 | <badge>PROPOSED</badge> |

## 2. 身份、权限和数据约束

1. `profiles` 描述用户资料；`community_memberships` 表达是否有效加入社区；`member_permissions` 表达用户能力。
2. `publish_posts` 不作为用户角色字段，不写入用户可编辑的 user metadata。
3. 首期邀请接受成功后，成员和 `publish_posts` 必须在受信任事务中创建；`grant_source = invite_default`。
4. 管理员本身仍是社区成员；管理成员/邀请的权限与写文章的权限分离。
5. 每次授权和撤销都必须保留事件记录，不能只覆盖一个 boolean 而丢失历史。
6. 发布权限撤销后，成员继续拥有阅读、评论、收藏能力；写作/编辑/发布操作被拒绝。既有文章不自动删除或自动变成公开内容；如需隐藏，走独立内容治理流程。
7. 旧本地演示 `user/editor/admin`、密码和 `followers/following` 数组只作为历史兼容数据；正式云端模型不得直接照搬。

## 3. 技术待决策与阻塞项

| ADR | 问题 | 当前记录 | 状态 |
|---|---|---|---|
| ADR-T01 | 最终后端平台 | Supabase 与其他托管 PostgreSQL 方案尚未完成 POC；本 SQL 是 PostgreSQL 目标模型，不代表平台已批准 | PROPOSED |
| ADR-T02 | Supabase project ref | README 记载 `wkywjpjfhpyxffsmmgka`；`supabase/config.toml` 和客户端指向 `ppdgfbixivvdpxjhfuva`；必须由负责人核验项目归属及数据 | BLOCKED |
| ADR-T03 | 登录方式 | 手机号、邮箱或组合方式尚未最终批准；本地固定 OTP 不是生产认证 | PROPOSED |
| ADR-T04 | 目标部署区域/网络 | 需按主要用户地区进行网页登录、API、登录、图片上传下载的真实网络 POC | PROPOSED |
| ADR-T05 | 生产认证账号创建 | Supabase Auth / 其他身份服务选择后，才确定邀请接受与 profile 创建实现 | BLOCKED |
| ADR-T06 | 管理员恢复/交接 | 需要至少一名可恢复的最高管理权限责任人；交接流程待设计 | PROPOSED |
| ADR-T07 | 内容治理权限 | 是否设 `moderate_content`、编辑角色、管理员是否可处理他人内容，需独立权限矩阵 | PROPOSED |
| ADR-T08 | 软删除/保留期限 | 删除恢复、永久清理及法律保留期限待确认 | PROPOSED |
| ADR-T09 | 修订保留 | 最近 20 个有效版本是建议值，不是已批准的强制保留数量 | PROPOSED |
| ADR-T10 | 图片存储 | Supabase Storage 或其他对象存储未定；区域与访问策略需 POC | PROPOSED |
| ADR-T11 | 中文全文搜索 | 先进行小数据集检索 POC，再决定 PostgreSQL 扩展或外部搜索 | PROPOSED |
| ADR-T12 | 受信任写入网关 | 推荐用服务端受信任网关承接邀请/成员/权限/设置等跨表事务；若采用 Supabase，候选为 Edge Functions + 受限事务 RPC；必须验证 actor capability，secret 不进浏览器 | PROPOSED · P0 architecture gate |
| ADR-T13 | 图片存储访问模型 | 首期成员资源使用 private bucket + RLS/短时 signed URL；public asset 单独审查；存储供应商仍待 POC | PROPOSED |
| ADR-T14 | 速率限制与滥用防护 | 邀请领取、OTP、评论、收藏、资料更新和邀请生成设置 IP/user/admin 维度限流；具体阈值按 POC 和风险确认 | PROPOSED · P0 before pilot |

## 4. 数据库设计决策

- 单一社区：首期不引入 `tenant_id` / 多租户模型。
- 身份主键：若最终采用 Supabase，`auth.users.id` 是身份来源，`profiles.id` 与之 1:1。
- 用户资料表不得保存密码；手机号/邮箱等认证凭据由 Auth 管理，不复制到公开 profile。
- 邀请 token 使用高熵随机值，数据库只存 SHA-256 摘要；领取使用条件更新和事务，防止并发复用。
- 当前权限表存储生效状态，权限事件表追加记录每次 grant/revoke。
- 文章正文以 Markdown 为事实源；标签和收藏用关系表，评论使用独立表，不再嵌入文章 JSON。
- 文章状态首期采用 `draft/published/archived`；暂不建设定时发布。
- `visibility` 只有 `members/public`；默认 `members`。草稿访问由状态与 RLS 控制，不因 `visibility` 让草稿可见。
- 所有公开 schema 表启用 RLS，并显式最小化 grants；首期不向 `anon` 授予业务表读取权限。

## 5. 旧文档与旧模型冲突处置

本台账和 [产品需求基线](PRODUCT-REQUIREMENTS.md) 优先于 2026-10-30 之前的初步云端路线设想。旧 `docs/REFACTOR-ROADMAP.md` 中“所有普通 user 默认可以发布文章”及“已发布文章对访客公开”的早期建议已被 ADR-P01/P03 替代。旧角色定义不再作为正式云端权限设计依据，但不意味着现在删除本地演示代码。

## 6. 决策变更规则

- 已确认决策如需修改，必须新增修订记录，写明原因、影响的需求、数据兼容和迁移要求。
- 开发人员不得把 `PROPOSED` 当作批准，不得自行决定 Supabase ref、认证方式、公开内容策略或用户数据清理策略。
- 影响身份、权限、可见范围、邀请凭证或数据库迁移的决定，必须在对应开发任务启动前批准。

## 3.1 合并前必须由负责人签署的产品/数据决策

以下内容会改变 RLS、外键、数据保留或邀请流程，不应由开发人员自行选择：

1. **ADR-P08 账号注销与外键策略：** 选择 Auth tombstone、业务主体独立于 Auth，或级联清除内容。建议 B（profile 独立主体），但须完成隐私/法律审查；在此之前禁止生产 migration。
2. **ADR-P07 被移除成员的内容：** 是否保留已发布内容对 active members 可见。建议保留已发布文章，草稿仍私有；下架走内容治理流程。
3. **ADR-P09 成员目录：** 是否只展示 active members 的 profile。建议 active-to-active，且不展示手机号/邮箱。
4. **ADR-P10 邀请绑定：** 是否绑定受邀人身份（邮箱/手机号）及具体投递渠道。建议绑定；需要先签署 ADR-T03 登录方式。
5. **ADR-T12 受信任写入网关：** 选择 Edge Function/其他 backend 的最终实现；在此之前邀请、权限和成员变更不得让浏览器直写底表。
6. **ADR-T14 限流：** 试用前批准每类操作的配置阈值和告警责任人。

SQL 中 profile directory 和 soft-delete 作者读取已采用最小暴露的参考策略；若上述 ADR 选择不同方案，须在 migration 前同步修改。
