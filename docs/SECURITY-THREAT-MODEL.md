# LiveBlog Sphere 安全威胁模型

- 版本：1.2.0
- 日期：2026-12-02
- 状态：V1.1 安全设计基线；尚未在真实后端环境验证
- 适用范围：首期邀请制熟人内容社区；Supabase 已选为目标平台，POC/Production 项目尚未创建

> 本文是工程威胁模型，不是合规认证或法律意见。最终部署前，必须结合选定的 Auth、PostgreSQL、Storage、托管区域和法律要求复审。

## 1. 保护资产

| 资产 | 安全目标 | 主要影响 |
|---|---|---|
| Auth 身份、手机号/邮箱、会话 | 防止冒用、泄漏和未授权登录 | 账号接管、隐私泄漏 |
| 邀请 token 与邀请状态 | 一次使用、不可猜测、不可重放 | 未授权入会 |
| membership 与 member_permissions | 只有可信管理操作可变更 | 未授权成员/发布权 |
| 文章草稿、已发布正文、修订 | 成员可见范围和作者归属正确 | 私密内容泄漏、内容篡改 |
| 评论和私人收藏 | 按文章可见性和本人关系授权 | 用户隐私和讨论泄漏 |
| profile 与头像 | 仅暴露批准的展示字段 | 成员资料枚举 |
| 封面和头像对象 | 与文章/成员可见性一致 | 通过图片 URL 绕过 RLS |
| 审计事件、备份 | 不被无权修改，能够追踪 | 事件抵赖、恢复失败 |
| 服务端密钥、数据库凭证 | 不进入浏览器、日志或 Git | 全库数据泄漏或权限绕过 |

## 2. 攻击者与滥用主体

1. 未登录的互联网访问者：扫描端点、猜测邀请码、访问公开 URL。
2. 已注册但未受邀/未加入的用户：尝试通过 API 绕过邀请流程。
3. active member（无发布权限）：尝试创建文章、读取他人草稿或篡改他人内容。
4. 有发布权限的作者：尝试改写他人文章、评论、标签和归属。
5. suspended/removed 成员：尝试使用旧会话、缓存 URL 或已知对象路径继续访问成员内容。
6. 社区管理员/内部操作者：误用或滥用邀请、成员和权限管理权；管理员权限不应自动包含私人收藏访问权。
7. 恶意或被攻陷的浏览器：修改请求体、调用 REST/RPC、伪造 user_id、读取前端 bundle。
8. 邀请接收渠道/链接预览机器人：意外暴露、转发或预取邀请 URL。
9. 服务端密钥持有者或密钥泄漏者：利用 service-role/secret 权限访问超出用户授权的数据。
10. 已有 Auth 用户：利用创建 Hook 不触发的路径绕过 invite-only 成员准入。
11. 内容治理操作者：滥用隐藏权限，或隐藏后不通知作者、不给理由和申诉。
12. 外部 Markdown 图片 URL：通过追踪像素、服务端抓取 SSRF 或绕过私有媒体授权。
13. 邮件和备份供应商：导致验证码不可达、个人信息外泄或文件恢复不完整。

## 3. 信任边界

- 浏览器与前端：完全不可信。按钮隐藏、React state、localStorage 角色、URL 参数均不是授权边界。
- Auth Provider：负责身份验证与会话签发；不负责决定社区成员资格或发布权限。
- 受信任应用后端：验证 JWT、检查当前能力、处理邀请/成员/权限等多表事务。
- PostgreSQL：唯一业务数据权威；通过 FK/CHECK/UNIQUE/事务、GRANT 和 RLS 实施最终数据约束。
- Storage：独立授权面；数据库 RLS 不会自动保护公开 bucket 或永久公开 URL。
- 日志、分析、错误追踪和通知渠道：视为可能被多人或供应商访问的外部数据面；必须脱敏。
- 备份和导出：复制了源数据的敏感程度，权限、保留、删除和恢复都需单独管理。

## 4. 威胁与控制矩阵

| ID | 威胁场景 | 预防/检测控制 | 必须有的测试 |
|---|---|---|---|
| TM-01 | 非成员调用 REST/RPC 读取 members 内容 | 无 anon 业务 grant；每张暴露表启用 RLS；active membership 校验 | anon、非成员、成员 A/B 的 SELECT 正反例 |
| TM-02 | 无发布权成员伪造 author_id 创建/修改文章 | RLS 同时检查 auth.uid、active membership、publish_posts；不可信任客户端字段 | reader 直接 INSERT/UPDATE/发布均拒绝 |
| TM-03 | 作者读取其他成员草稿或软删除文章 | posts 与 revisions 的 owner predicate；已删除记录只对 active owner 暴露 | A 不能读 B；B 可读取自己回收站；其他成员不能读 |
| TM-04 | 邀请被猜测、重放、并发领取 | 高熵随机 token、只存 hash、单次条件 UPDATE、唯一约束、限流、事件审计 | 无效/过期/撤销/已领取 token 拒绝；并发只有一个成功 |
| TM-05 | 邀请链接被转发、浏览器历史或 Referer 泄漏 | ADR-P10 决定身份绑定；token 不进 query/path；fragment/manual code、no-referrer、移除地址栏 token、无第三方脚本 | Referer/日志/分析无 token；链接预览不消费；绑定对象不匹配拒绝 |
| TM-06 | 已移除成员借旧 session 或图片 URL 访问社区 | 请求每次校验当前 membership；Storage 使用私有对象和短时 signed URL | suspended/removed 旧会话访问 API、对象均拒绝 |
| TM-07 | 通过公开文章封面/头像绕过 members-only | private bucket、Storage RLS、短期签名 URL；public assets 单独流程 | 非成员不能下载已知对象 path 或重用过期签名 URL |
| TM-08 | 枚举其他成员手机号/邮箱/私密收藏 | Auth 凭据不复制 profile；profile 只返回白名单；favorites 仅本人 SELECT | A 不能读取 B 凭据/收藏；管理权限不能越权 |
| TM-09 | 管理员变更成员/权限后无审计 | membership_events、member_permission_events、invitation_events 同事务追加 | 每种管理动作检查事件一致性，禁止 UPDATE/DELETE |
| TM-10 | service-role/secret key 泄漏或越权使用 | 仅服务端 secrets；最小化使用；每个 gateway 显式验证 actor capability；密钥轮换和审计 | 前端 bundle / Git 无 secret；低权限 actor 调用管理 endpoint 被拒 |
| TM-11 | 评论、收藏、OTP 或邀请创建遭自动化滥用 | IP/user/admin 维度速率限制、退避、配额、异常告警 | 超限返回 429/冷却；合法低频请求仍成功 |
| TM-12 | Auth 用户删除与业务外键冲突，或误删他人内容 | 稳定 profiles.id；仅 profiles.auth_user_id -> auth.users ON DELETE SET NULL；业务/审计 FK -> profiles ON DELETE RESTRICT；注销只做 tombstone | Auth 删除成功后 auth_user_id 置空；Auth API 失败时 profile 已 removed/anonymized 且业务访问仍拒绝；文章/评论/审计仍关联原 profile；禁止业务数据级联删除 |
| TM-13 | 账号/成员状态和文章可见性语义混乱 | 已发布内容可见性按读者 membership 判断；作者被移除不自动下架；草稿作者仅 active 时可读；恢复后访问恢复 | 移除作者的已发布文章仍对其他 active members 可见；移除作者不可读草稿；恢复后草稿可读 |
| TM-14 | 恶意用户调用身份映射函数或尝试伪造 profile_id | current_profile_id() 无参数，只使用 auth.uid() 查找映射；SECURITY DEFINER 空 search_path；撤销 PUBLIC/anon，authenticated 最小执行 | 任意用户调用只能得到自己的 profile ID；无映射返回 NULL；不能传入其他 user/profile ID；函数 ACL 与 Supabase Advisors 检查通过 |
| TM-15 | directory_visible 与 membership 状态不同步，导致目录泄露或成员被隐藏 | 仅受信任成员状态事务更新内部投影；与 membership.status 同事务；客户端无列权限 | active 对应 true；suspended/removed/无 membership 对应 false；并发状态切换和事务回滚后两表一致 |

## 5. 强制安全验收身份矩阵

隔离数据库至少准备：

- anon；
- Auth user A：无 membership；
- active member B：无 publish_posts；
- active publisher C；
- active manager D：manage_members 但无自动 publish_posts；
- suspended member E；
- removed member F；
- Owner/管理员（有明确管理能力的测试主体）。

按每张表逐项验证 SELECT、INSERT、UPDATE、DELETE、RPC 和 Storage 操作。至少覆盖 IDOR、伪造 author_id、伪造 user_id、越权枚举、directory_visible 状态投影、跨文章评论回复、软删除恢复、并发领取、Auth identity 删除/重绑和权限撤销后的旧会话。

针对 ADR-P07，必须单独执行以下写策略拒绝测试：
- suspended member E、removed member F 均不得 INSERT `post_revisions`；
- suspended member E、removed member F 均不得 INSERT `post_tags`；
- suspended member E、removed member F 均不得 DELETE `post_tags`；
- E 恢复为 active 后，只有其仍持有 `publish_posts` 且目标文章属于本人时，上述操作才可按策略成功；F 不得因旧会话继续访问。
- 收藏删除按本期统一成员区边界执行：suspended/removed 用户不能通过 `favorites_self_delete` 执行成员区写操作。

针对 ADR-P09 的列级权限交互，必须在真实 PostgreSQL 测试中证明：authenticated 不能直接 SELECT/UPDATE `profiles.directory_visible`，但查询获准公开资料列时，引用该内部列的 `profiles_member_read` RLS 策略仍能正常评估。若运行时权限模型不允许该组合，必须调整投影/RLS 设计，不得直接向客户端开放内部列。

## 6. 试用前安全门槛

- V1.1 邀请准入、已有 Auth 用户路径、moderate_content、注销删除/匿名保留、私有 Storage 和限流规则必须落实到实现并通过对应测试。C1/C2 未通过前不得进入真实用户试用。
- 所有 public schema 业务表启用 RLS；grants 与 policies 独立检查。
- 不存在浏览器可调用的无权限限制管理 RPC；current_profile_id() 作为唯一例外通过专项评审，其余 SECURITY DEFINER 函数须单独批准。
- Storage 不通过永久公开 URL 暴露成员内容。
- OTP、邀请码、评论、收藏、资料修改和邀请创建有速率限制/配额。
- 审计事件覆盖邀请、成员、权限和关键内容治理；日志没有明文 token、手机号、邮箱或文章私密正文。
- 隐私告知、数据导出、注销、保留期限和事件响应流程可供试用成员查阅。
- 备份恢复和密钥轮换已有演练记录。

## 7. 当前残余风险与禁止推断

- Supabase 和邮箱 OTP 方向已确认；Production 区域、SMTP 供应商和项目仍需 C1/C2；本文威胁控制尚未实测。
- SQL 文件是设计参考，不是 production migration；文档静态检查不能证明 RLS 安全。
- 邀请绑定载体已确定为邮箱；联系方式 HMAC 只用于 pending 邀请，终态清除；已有 Auth 用户不得绕过共同领取事务。
- 在隔离环境完整跑通安全测试之前，不得宣称“生产级安全”或开放公网注册/公开发布。

## 8. V1.1 新增威胁与控制

| ID | 威胁场景 | 控制 | 必须测试 |
|---|---|---|---|
| TM-16 | 已有 Auth 用户不触发 Before User Created Hook，绕过邀请准入 | Hook 仅为新身份预检；已有与新用户共用邀请领取事务，事务重验 JWT、已验证邮箱、pending 邀请 HMAC 和 Profile 映射 | Auth-only 用户无邀请不能入会；已有用户用匹配邀请成功；邮箱不匹配/未验证/并发/移除成员重邀均按规则处理 |
| TM-17 | moderate_content 被滥用或隐藏后无通知 | 独立最小权限、隐藏原因和审计、作者通知及申诉；不泄露举报人不必要信息 | manage_members-only 无内容治理权限；作者收到理由；申诉/恢复事件完整 |
| TM-18 | 注销匿名化可逆或正文仍含个人信息 | 默认删除；匿名保留须用户主动选择，仅可选已发布内容，清除映射和可识别内容；法律复核 | 无数据库映射/元数据可反查；草稿不保留；删除请求不被 30 天软删除阻挡 |
| TM-19 | 外链图片追踪、服务器抓取 SSRF 或绕过私有媒体 | 只自动加载站内 private media；外链是普通链接；旧外链逐条人工确认，不盲目抓取 | 不发起任意外链请求；非成员不能读取私有对象；EXIF/元数据清理 |
| TM-20 | OTP 邮件不可达或应用/Auth/SMTP 限流不一致 | Custom SMTP、SPF/DKIM/DMARC、送达和退信监控；联合限流 | QQ/163/126/Outlook/Gmail 收件，重发、错误、429 和供应商异常 |
| TM-21 | 数据库恢复但 Storage 对象丢失，或异地备份未经评估 | DB 与 Storage 文件双备份；对象路径/大小/hash 清单；备份区域纳入数据流台账 | 同一恢复点恢复数据库和文件并校验完整性，测量 RPO/RTO |
| TM-22 | POC 与 Production 共用项目导致数据污染或区域迁移风险 | 独立项目；POC 只用合成数据；项目区域不可原地修改 | 凭据、URL、Storage、Auth、邮件和数据集隔离；POC 无真实成员资料 |

## 9. V1.1 验证状态提醒

本威胁模型是设计和测试要求，不是安全认证。当前 SQL 仍为参考稿；未执行 migration、未连接 Supabase、未运行真实 PostgreSQL RLS/Storage 测试。POC、法律审查和 DB-05/DB-09 正反向测试通过前，不得声明生产级安全或启动真实成员试用。
