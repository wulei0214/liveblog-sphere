# LiveBlog Sphere 产品与技术决策台账（ADR）

- 版本：1.2.0
- 日期：2026-11-30
- 状态：核心产品决策已确认；后端平台、登录方式和部署区域仍待决策

状态约定：`ACCEPTED` 已由负责人确认；`PROPOSED` 待确认；`DEFERRED` 延后；`BLOCKED` 前置条件未满足。

## 1. 已确认决策

| ADR | 决策 | 正式结论 | 状态 |
|---|---|---|---|
| ADR-P01 | 文章默认可见范围 | 已发布文章默认 `members`；公开发布默认关闭；草稿仅作者可见 | ACCEPTED |
| ADR-P02 | 首期成员加入方式 | 仅邀请加入；单次使用邀请；首期不开放自行注册 | ACCEPTED |
| ADR-P02-A | 未来自行注册 | 后续可以开放注册；注册成功不自动获得发布权限 | ACCEPTED |
| ADR-P03 | 统一成员身份 | 所有加入者统一为社区成员，不建立读者/作者两套账号 | ACCEPTED |
| ADR-P03-A | 发布权限 | `publish_posts` 与成员身份分离；首期受邀成员默认授予；未来自注册成员默认不授予 | ACCEPTED |
| ADR-P03-B | 发布权限授予 | 管理员可授予/撤销；未来可增加资格申请/任务判断；首期不做复杂积分成就 | ACCEPTED |
| ADR-P04 | 作者直接发布 | 有 `publish_posts` 的成员可直接发布自己的文章，不要求逐篇审批 | ACCEPTED |
| ADR-P05 | 收藏 | 收藏独立于点赞且仅本人可见；首期不开发点赞 | ACCEPTED |
| ADR-P06 | Live 范围 | Live 指 L1 近实时刷新；不做 SSE/WebSocket 或事件直播流 | ACCEPTED |
| ADR-P07 | 成员暂停/移除后的历史内容 | 已发布文章保留原可见范围，对其他 active members 继续可见；作者暂停/移除期间失去成员区访问；草稿保留但作者不可访问，交由后续获批的内容治理/恢复流程处置；恢复为 active 后作者对本人文章和草稿的访问自动恢复 | ACCEPTED · 2026-11-30 |
| ADR-P08 | 账号注销与 Auth 身份解绑 | 采用 B：`profiles` 是稳定业务主体，`auth.users` 是可替换认证身份；`profiles.auth_user_id` 使用 `ON DELETE SET NULL` + 非 NULL 唯一索引；注销时匿名化 profile、撤销成员/权限并解除 Auth 绑定，文章/评论/修订/审计继续引用 tombstone profile | ACCEPTED · 2026-11-30 |
| ADR-P09 | 成员资料可见性 | active members 可查看 active members 的公开资料字段；历史文章署名可展示最小作者资料；手机号/邮箱不存入 profiles；suspended 成员可读写自己的资料但不能浏览成员目录；removed 成员不可更新资料；RLS 使用事务同步的内部 directory_visible 投影 | ACCEPTED · 2026-11-30 |
| ADR-P10 | 邀请绑定与投递 | 邀请绑定经验证的主联系方式；具体为邮箱或手机号依 ADR-T03 登录方式决定；首期不允许 unbound bearer invite；使用 HMAC-SHA-256 摘要，不保存明文联系方式或 token | ACCEPTED · carrier pending ADR-T03 |
| ADR-P11 | 用户名改名与重用 | 保留用户名历史映射并设置冷却期，避免熟人社区身份冒充；具体期限在上线前确定 | PROPOSED |
| ADR-T12 | 受信任写入网关 | 邀请/成员/权限/社区设置等跨表写操作必须经受信任服务端和事务边界；Supabase 候选为 Edge Functions + 受限事务 RPC，最终平台待 POC | ACCEPTED · security boundary; provider implementation pending |
| ADR-T13 | 图片存储访问模型 | 首期成员资源使用 private bucket + Storage RLS/短时 signed URL；供应商和区域待 POC | PROPOSED |
| ADR-T14 | 速率限制与滥用防护 | 邀请领取、OTP、评论、收藏、资料更新和邀请生成设置 IP/user/admin 维度限流；具体阈值待 POC 与试用风险确认 | PROPOSED |

## 2. 身份、成员资格和权限约束

1. `profiles.id` 是永久稳定的业务主体 ID，不等于 Auth UUID，也不随认证提供方变化。
2. `profiles.auth_user_id` 是当前认证身份映射，可空；每个 Auth 用户最多绑定一个 profile，一个 profile 同一时刻最多绑定一个 Auth 用户。
3. `profiles.directory_visible` 是内部目录可见投影，必须与 `community_memberships.status='active'` 在同一受信任事务中同步；不向客户端授予读取或更新权限。
4. `community_memberships.user_id`、`member_permissions.user_id`、内容作者字段和审计主体字段全部引用 `profiles(id)`，不直接引用 `auth.users(id)`。
5. `current_profile_id()` 是唯一的 Auth→业务身份转换入口；函数只依据当前 JWT 的 `auth.uid()` 查找自己的映射，不接受 user/profile 参数。
6. `publish_posts` 不作为用户角色字段，不写入可由用户编辑的 user metadata。
7. 首期邀请领取成功后，必须在同一受信任事务中完成 invitation claim、profile 绑定/创建、membership 激活、`directory_visible=true`、默认授予 `publish_posts` 和事件审计。
8. 管理员本身仍是社区成员；`manage_members` 与 `publish_posts` 分离。
9. 每次授权、撤销、成员状态变化和邀请生命周期变化均须追加审计事件。
10. 被移除成员的已发布文章不因作者状态变化自动删除、归档或公开；草稿不对其他成员开放。
11. Auth 用户物理删除只解除 `profiles.auth_user_id`；不得级联删除业务 profile 或其内容/审计关系。注销采用可重试的两阶段流程：先在数据库事务内完成 profile tombstone、membership removed、directory_visible=false、权限撤销和审计；再由受信任服务端调用 Auth Admin API 撤销/删除身份，FK 自动 SET NULL。Auth API 失败时业务访问仍被封锁，允许安全重试；禁止直接从控制台绕过业务注销流程删除 Auth 用户。

## 3. 技术待决策与阻塞项

| ADR | 问题 | 当前记录 | 状态 |
|---|---|---|---|
| ADR-T01 | 最终后端平台 | Supabase 与其他托管 PostgreSQL 方案尚未完成 POC | PROPOSED |
| ADR-T02 | Supabase project ref | README 记载 `wkywjpjfhpyxffsmmgka`；`supabase/config.toml` 和客户端指向 `ppdgfbixivvdpxjhfuva`；必须由负责人核验 | BLOCKED |
| ADR-T03 | 登录方式 | 手机号、邮箱或组合方式尚未批准；本地固定 OTP 不是生产认证 | PROPOSED |
| ADR-T04 | 目标部署区域/网络 | 需按主要用户地区进行网页登录、API、登录和图片传输 POC | PROPOSED |
| ADR-T05 | 生产认证账号创建 | 依赖 Auth provider 选型；不得由浏览器创建/绑定业务 profile | BLOCKED |
| ADR-T06 | Owner 恢复/交接 | 需要可恢复的最高管理权限责任人和双人交接机制 | PROPOSED |
| ADR-T07 | 内容治理权限 | `moderate_content`、被移除作者草稿处置及管理员内容操作范围需单独权限矩阵 | PROPOSED |
| ADR-T08 | 注销保留期限 | tombstone、审计、联系方式摘要的保留期限及法律例外待负责人/法律顾问核验 | PROPOSED |
| ADR-T09 | 修订保留 | 最近 20 个有效版本为建议值，不是已批准的强制保留数量 | PROPOSED |
| ADR-T10 | 图片存储 | Storage 供应商、区域与费用待 POC | PROPOSED |
| ADR-T11 | 中文全文搜索 | 先进行小数据集检索 POC | PROPOSED |
| ADR-T15 | 联系方式绑定与恢复 | 联系方式载体依 T03；是否保留联系方式 HMAC 用于账号恢复须纳入隐私告知和保留期限评审 | PROPOSED |

## 4. 数据库决策

- 单一社区，首期不引入多租户 `tenant_id`。
- `profiles.id` 由业务数据库生成 UUID；`profiles.auth_user_id` 可空并 FK 到 `auth.users(id) ON DELETE SET NULL`，建立 `WHERE auth_user_id IS NOT NULL` 的唯一索引。
- Auth 删除后，唯一索引槽位释放；重新注册不能自动认领旧 profile，必须通过已验证联系方式/邀请或人工恢复流程完成可信重绑。
- 业务表、内容表和审计表一律引用 `profiles(id)`；历史审计的主体和 actor 外键使用 `ON DELETE RESTRICT`，保留 tombstone 归属。
- profile 仅包含公开资料及内部身份映射字段；手机号/邮箱不存入 `profiles`。Data API 只授予公开字段 SELECT，身份映射字段不得暴露。
- `current_profile_id()` 是唯一的 `SECURITY DEFINER` RLS 身份桥接例外：空 search_path、schema-qualified 对象、无参数、内部使用 auth.uid()、Supabase 下由 postgres 持有、拒绝 PUBLIC/anon 执行、仅 authenticated 可执行；必须独立安全审查并运行 Supabase Advisors。
- 邀请 token 与联系方式均不存明文；token 使用高熵随机值摘要，联系方式使用服务端 secret 参与的 HMAC-SHA-256，避免低熵手机号/邮箱的离线字典攻击。
- 首期邀请 binding_mode 固定为 `verified_primary_contact`；不启用开放 bearer invite。
- 文章正文以 Markdown 为唯一事实源；标签、评论、收藏和权限使用关系表。
- 所有 public schema 业务表启用 RLS，并显式最小化 grants；首期不向 anon 授予业务表读取权限。

## 5. 旧文档与旧模型冲突处置

本台账和 [产品需求基线](PRODUCT-REQUIREMENTS.md) 优先于旧路线设想。旧模型中的普通 user 默认可发布、访客默认可见、Auth UUID 直接作为全部业务主键等假设均已被本台账替代；这不代表现在删除本地演示代码。

## 6. 决策变更规则

- 已确认决策如需修改，必须新增修订记录，写明原因、影响需求、数据兼容和迁移要求。
- 开发人员不得把 PROPOSED 当作批准，不得自行决定 Supabase ref、认证方式、联系方式 HMAC 保留期限或公开内容策略。
- 身份、权限、可见范围、邀请凭证或数据库迁移变更，必须在任务启动前有对应 ADR 和回滚/恢复方案。
