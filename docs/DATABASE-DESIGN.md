# LiveBlog Sphere 数据库设计说明

- 文档版本：1.2.0
- 日期：2026-12-02
- 状态：V1.1 目标模型已决策；POC、法律复核和生产 migration 尚未执行
- 适用阶段：首期邀请制社区 + 后续开放注册的兼容设计
- SQL 参考：[identity-content-schema-reference.sql](sql/identity-content-schema-reference.sql)

> **重要：本文件是设计基线，不是数据库实施完成报告。** 当前仓库 `supabase/` 没有正式 migrations；本文件 SQL 只能作为后续 migration 编写依据。未确认项目 ref、后端方案和登录方式前，不得连接或执行。

## 1. 设计原则

1. 单一社区，首期不建设多租户 `tenant_id`。
2. 身份、成员资格、业务能力分离：Auth identity → profile → membership → permissions。
3. 首期邀请加入；邀请码单次使用；邀请成功后在一个受信任事务中创建/激活 membership 并授予 `publish_posts`。
4. 未来开放自行注册时，只切换注册模式并新增授权流程；新注册用户默认不获得 `publish_posts`。
5. 已发布文章默认 `members`，`public` 默认关闭；首期不向 `anon` 授予业务表访问权限。
6. 正式关系数据不得继续把标签、评论、收藏或权限数组嵌在文章/用户 JSON 中。
7. 任何权限由服务端和 PostgreSQL RLS 执行；前端状态只用于界面呈现。
8. 权限授予、撤销和成员状态变更保留可追踪事件。
9. 不引入首期不需要的积分/成就、点赞、关注、私信、复杂工作流或多余基础设施。

## 2. ER 关系总览

```mermaid
erDiagram
  AUTH_USERS ||--o| PROFILES : "current auth link"
  PROFILES ||--o| COMMUNITY_MEMBERSHIPS : "member status"
  INVITATIONS ||--o| COMMUNITY_MEMBERSHIPS : "single claim"
  INVITATIONS ||--o{ INVITATION_EVENTS : "lifecycle audit"
  PROFILES ||--o{ MEMBER_PERMISSIONS : "capabilities"
  PROFILES ||--o{ MEMBER_PERMISSION_EVENTS : "permission audit"
  PROFILES ||--o{ MEMBERSHIP_EVENTS : "membership audit"
  PROFILES ||--o{ INVITATIONS : "creates"
  PROFILES ||--o{ POSTS : "author"
  POSTS ||--o{ POST_REVISIONS : "revisions"
  POSTS ||--o{ POST_TAGS : "tag links"
  TAGS ||--o{ POST_TAGS : "tag"
  CATEGORIES ||--o{ POSTS : "category"
  POSTS ||--o{ COMMENTS : "comments"
  COMMENTS ||--o{ COMMENTS : "one-level replies"
  PROFILES ||--o{ COMMENTS : "comment author"
  PROFILES ||--o{ FAVORITES : "private favorites"
  POSTS ||--o{ FAVORITES : "favorited post"
```

### 2.1 核心关联与基数

| 关系 | 基数 | 约束/含义 |
|---|---|---|
| `auth.users` → `profiles` | 1:0..1 | `profiles.auth_user_id` 唯一且可空；Auth 删除只解除绑定 |
| `profiles` → `community_memberships` | 1:0..1 | 一个业务主体最多一条当前成员状态记录；历史变化写 `membership_events` |
| `invitations` → `community_memberships` | 1:0..1 | `invitation_id` 唯一；一张邀请最多成功领取一次 |
| `profiles` → `member_permissions` | 1:N | 每个业务主体可有多个独立能力，如 `publish_posts` |
| `member_permissions` → `member_permission_events` | 1:N（逻辑关系） | 事件按用户和权限代码记录，禁止覆盖历史 |
| `posts` → `post_revisions` | 1:N | 每篇文章多个快照，版本号对文章唯一 |
| `posts` ↔ `tags` | N:M | 通过 `post_tags` 关联表 |
| `categories` → `posts` | 1:N | 文章可无分类或属于一个分类 |
| `posts` → `comments` | 1:N | 评论独立存储；评论回复最多一级 |
| `profiles` ↔ `posts`（收藏） | N:M | 通过 `favorites`；同一成员对同一文章最多一条收藏 |

## 3. 表清单与职责

| 表 | 核心用途 | 首期读写边界 |
|---|---|---|
| `profiles` | 社区展示资料 | 成员可读；用户仅更新自己的公开资料；由受信任流程创建 |
| `community_settings` | 注册模式、默认可见性、公开开关 | 成员只读；仅受信任管理流程修改 |
| `invitations` | 单次邀请凭证摘要、有效期、领取/撤销状态 | 不向浏览器直接暴露；受信任服务端操作 |
| `invitation_events` | 创建/领取/撤销不可覆盖的审计历史 | 仅受信任服务端追加；浏览器无直接访问 |
| `community_memberships` | 当前成员状态与加入来源 | 用户只读自己的成员状态；变更由受信任流程执行 |
| `membership_events` | 加入、暂停、恢复、移除的审计历史 | 用户只读自己的事件；仅受信任流程写入 |
| `member_permissions` | 当前有效能力集合 | 用户只读自己的能力；授予/撤销走受信任流程 |
| `member_permission_events` | 能力授予/撤销审计 | 用户可按产品策略读取自己的变更记录；仅受信任流程写入 |
| `posts` | 文章主记录 | 有 `publish_posts` 的 active member 可写自己的文章；成员可读已发布成员文章 |
| `post_revisions` | 文章修订快照 | 作者/有权成员可读；只追加，不允许客户端改写历史快照 |
| `categories` | 文章分类 | active member 只读；管理写入由受信任流程执行 |
| `tags` | 文章标签 | active member 只读；管理写入由受信任流程执行 |
| `post_tags` | 文章与标签关系 | 按文章可见性读取；作者且有发布权时管理自己的关系 |
| `comments` | 评论与一级回复 | active member 仅能对可见的已发布文章评论；只能编辑/软删除自己的评论 |
| `favorites` | 私人收藏 | 仅收藏者自己可读、增删；管理员默认不可查看 |

不为首期创建 `likes`、`follows`、`messages`、`achievements`、`points`、`author_levels` 等表。

## 4. 字段与约束

以下列出正式数据库模型的核心字段。SQL 参考脚本包含对应 DDL、索引、RLS 和基础触发器。

### 4.1 `profiles`

| 字段 | 类型 | 规则 |
|---|---|---|
| `id` | uuid | PK；稳定业务主体 ID，独立生成，不引用 Auth UUID |
| `auth_user_id` | uuid | 可空；FK `auth.users(id) ON DELETE SET NULL`；非 NULL 部分唯一索引 |
| `username` | text | 必填；大小写不敏感唯一索引 |
| `display_name` | text | 展示昵称；注销时改为“已注销成员” |
| `avatar_url` | text | 可空；注销时清空 |
| `bio` | text | 可空；注销时清空 |
| `is_anonymized`, `anonymized_at` | boolean / timestamptz | tombstone 标记及时间，成对约束 |
| `directory_visible` | boolean | 内部目录可见投影；仅受信任成员状态事务更新，不授予客户端读取/写入 |
| `created_at`, `updated_at` | timestamptz | 数据库维护 |

`profiles.id` 是永久稳定的业务主体。手机号/邮箱、密码、OTP、会话 token 不复制到 `profiles`；认证凭据由 Auth provider 管理。Data API 仅授予公开资料列 SELECT，不授予 `auth_user_id`、`is_anonymized`、`anonymized_at` 的列读取。普通成员只能更新 `display_name/avatar_url/bio`。客户端不可写身份映射、tombstone 或 `directory_visible` 字段。
### 4.2 `community_settings`

| 字段 | 类型 | 首期值/约束 |
|---|---|---|
| `setting_id` | smallint | 固定为 `1` 的单例行 |
| `registration_mode` | text | `invite_only`；未来可切换 `open` |
| `default_post_visibility` | text | 固定默认 `members` |
| `public_posts_enabled` | boolean | `false` |
| `updated_at` | timestamptz | 数据库维护 |

打开公开发布不只是改此表，还必须通过 ADR 更新 grants、RLS、RSS、SEO、分享预览、图片资源与缓存策略。

### 4.3 `invitations`

| 字段 | 类型 | 规则 |
|---|---|---|
| `id` | uuid | PK |
| `token_hash` | text | SHA-256 十六进制摘要；唯一；64 位小写十六进制；禁止存明文 token |
| `created_by` | uuid | 引用创建者 profile |
| `binding_mode` | text | 首期固定 `verified_primary_contact`；不启用 unbound bearer invite |
| `bound_contact_type` | text | 首期固定为 `email`；仅 pending 邀请非空 |
| `bound_contact_hash` | text | 规范化已验证主联系方式的 HMAC-SHA-256；pepper 仅在服务端 |
| `expires_at` | timestamptz | 必填；必须晚于创建时间 |
| `claimed_by`, `claimed_at` | uuid / timestamptz | 两者同时为空或同时非空；唯一领取者 |
| `revoked_by`, `revoked_at` | uuid / timestamptz | 撤销者和时间；撤销后不可领取，终态清除 HMAC |
| `expired_at` | timestamptz | 过期 worker 标记；与 claimed_at/revoked_at 终态互斥 |
| `note` | text | 可空的内部备注，不放秘密 |
| `created_at` | timestamptz | 创建时间 |

单次使用由唯一约束和条件更新共同保证；pending 邀请有效期为 7 天，终态后必须清除联系方式 HMAC。领取必须同时要求 claimed_at、revoked_at、expired_at 为空，邮箱 HMAC 与当前已验证邮箱匹配且 expires_at 尚未到期；同一事务清除 HMAC 并标记领取。并发请求只有一个能获得返回行。

### 4.4 `community_memberships`

| 字段 | 类型 | 规则 |
|---|---|---|
| `user_id` | uuid | PK；FK `profiles(id) ON DELETE RESTRICT` |
| `status` | text | `active / suspended / removed` |
| `join_method` | text | `invitation / self_registration / admin_added` |
| `invitation_id` | uuid | 邀请加入时必填；唯一；其他加入方式必须为空 |
| `joined_at` | timestamptz | 成员关系建立时间 |
| `updated_at` | timestamptz | 更新时间 |

成员表表达当前状态，不删除来保留状态历史。管理员暂停/移除不是用户注销：不自动删除内容，已发布文章按 ADR-P07 对其他 active members 保持可见；隐藏内容需 moderate_content。

### 4.5 `member_permissions` 与 `member_permission_events`

当前权限表使用唯一键 `(user_id, permission_code)`，至少支持：

- `publish_posts`：允许创建草稿、编辑自己的文章、发布自己的文章。
- `manage_members`：允许管理邀请、成员状态和发布权限；不自动代表可以查看私人收藏或管理他人文章。
- `moderate_content`：允许隐藏/恢复他人文章和评论、提交处理理由并处理申诉；独立于前两项能力。

权限来源：`invite_default / admin_grant / qualification / owner_setup / system`。首期实际使用 `invite_default`、`admin_grant`、`owner_setup`。`qualification` 只作为未来来源枚举预留，不表示首期实现了成就系统。

当前状态行保留 `is_active`、`granted_by`、`granted_at`、`grant_source`、`revoked_by`、`revoked_at`、`revoke_reason`。每次授予/撤销同一事务追加到 `member_permission_events`，记录 actor、目标用户、权限代码、动作、来源、原因和时间。事件表不允许客户端 UPDATE/DELETE。

**权限继承规则：** `manage_members` 不自动赋予 `publish_posts` 或 `moderate_content`；三项能力独立授予。Owner Bootstrap 只允许一次性可信初始化；紧急恢复走带外基础设施恢复流程，禁止客户端自助提权。

### 4.6 `posts`

| 字段 | 类型 | 规则 |
|---|---|---|
| `id` | uuid | PK |
| `author_id` | uuid | 必填；FK `profiles(id) ON DELETE RESTRICT`，永久稳定业务主体 |
| `title` | text | 必填 |
| `slug` | text | 必填；未软删除文章全局唯一 |
| `content_markdown` | text | 正文唯一事实源 |
| `excerpt` | text | 可空/派生摘要，避免作为另一份正文真源 |
| `category_id` | uuid | 可空；引用 categories |
| `cover_image_path` | text | 可空；只存对象路径，不依赖永久公开 URL |
| `status` | text | `draft / published / archived`；首期不做 `scheduled` |
| `visibility` | text | `members / public`；默认 `members` |
| `published_at` | timestamptz | 草稿可空；发布时写入 |
| `created_at`, `updated_at` | timestamptz | 数据库维护 |
| `deleted_at` | timestamptz | 普通软删除 30 天恢复期；到期由可信清理任务永久删除正文、普通修订和关联媒体；注销删除另走快速流程 |

首期客户端 INSERT/UPDATE 只允许 `visibility='members'`，公开开关关闭时数据库拒绝任何 public 文章。文章作者由 author_id 单列表达，不嵌入作者对象。正式表不保存 tags[]、likes[]、comments[]。正文图片使用独立媒体元数据和 private Storage object path；不自动加载任意外链图片。

### 4.7 `post_revisions`

`id`、`post_id`、`revision_no`、`title`、`content_markdown`、`excerpt`、`changed_by`、`change_note`、`created_at`。`(post_id, revision_no)` 唯一；每次保存或恢复产生新版本，不回写旧快照。每篇文章保留最近 20 份历史快照，加当前版本；超过上限清理最旧普通修订；恢复历史版本产生新版本。

### 4.8 `categories`、`tags`、`post_tags`

- `categories`：`id/name/slug/description/created_at/updated_at`；首期一级分类，不设置 parent_id。
- tags 通过 post_tags 关联，一篇文章可使用多个标签。
- `tags`：`id/name/slug/created_at`；slug 唯一。
- `post_tags`：`post_id + tag_id` 复合主键；防止同篇文章重复绑定同一标签。

### 4.9 `comments`

字段：`id`、`post_id`、`author_id`、`parent_id`、`content`、`created_at`、`updated_at`、`deleted_at`。通过 `(parent_id, post_id)` 复合外键约束回复必须属于同一文章，再由触发器/服务端约束最大深度为一级。正式首期不允许跨文章回复或多级评论树。 active author 可以读取自己的软删除评论并恢复；其他成员只读取未删除且关联文章可见的评论。作者身份和 post_id 不可修改。

### 4.10 `favorites`

字段：`user_id`、`post_id`、`created_at`；复合主键 `(user_id, post_id)` 防止重复收藏。只允许对当前成员可见的已发布文章收藏；收藏关系只有本人可读取。管理权限不包含查看成员私有收藏。公开发布经批准开启后，active member 可以收藏公开文章，但仍需检查 `public_posts_enabled`。

### 4.11 账号注销、匿名化与外键策略（ADR-P08 已确认 B）

**正式选择 B：业务 profile 与 Auth identity 分离。** `profiles.id` 是稳定业务主体 UUID；`profiles.auth_user_id` 是当前认证身份映射，允许 NULL，并建立 `WHERE auth_user_id IS NOT NULL` 的唯一索引。

#### 关系和删除行为

- 唯一允许引用 `auth.users(id)` 的业务 FK 是 `profiles.auth_user_id`，使用 `ON DELETE SET NULL`。
- `community_memberships.user_id`、`member_permissions.user_id`、`posts.author_id`、`comments.author_id`、`post_revisions.changed_by`、`favorites.user_id`、`invitations.created_by/claimed_by/revoked_by` 以及审计表 actor/subject/user 字段均引用 `profiles(id)`。
- 内容与审计主体外键使用 `ON DELETE RESTRICT`；正常注销不物理删除 profile，避免历史内容和审计归属丢失。
- Auth 用户删除后，`auth_user_id` 自动变为 NULL，唯一索引槽位释放；新 Auth 用户不能自行指定 profile ID，必须通过已验证联系方式/邀请或人工恢复流程完成受信任重绑。
- 重新绑定必须保证目标 profile 当前没有 auth_user_id、当前 Auth 会话确属调用者、联系方式已在 Auth provider 验证，并在事务中更新映射；不能仅凭请求体的 profile_id/email/phone 完成。

#### 注销删除与匿名保留

注销不是一个跨 Auth API 与 PostgreSQL 的单一 ACID 事务，采用幂等、可重试两阶段流程：

1. 用户在注销界面选择“删除我的内容”（默认）或“匿名保留部分已发布内容”，并在执行前预览对象清单。
2. 第一数据库事务立即撤销 Membership/权限、设置 directory_visible=false、封锁业务访问并追加审计；提交后可信服务端撤销会话并调用 Auth Admin API 删除 Auth identity。Auth API 失败时访问持续被封锁并可重试。
3. 默认删除路径清理本人文章、评论、草稿、修订、本人媒体和可删除识别资料；为维持讨论结构，可保留不含个人信息的“内容已删除”占位和其他成员独立评论。
4. 匿名保留路径只保留用户主动逐项选择的已发布内容；删除草稿和不符合条件的内容，清除作者映射、可识别元数据、媒体 EXIF 和正文可识别个人信息。匿名化不得留下可逆 Profile 映射；仅改显示名不构成匿名化。
5. 法定保存期限未届满或技术上难以删除的个人信息，应停止除存储和必要安全保护以外的处理；删除例外、匿名化范围、审计保留期和流程须法律顾问书面复核后才能生产使用。普通 30 天软删除不能延迟个人信息删除请求。

#### 联系方式与恢复边界

当前不在 profiles 保存邮箱/手机号；联系方式 HMAC 仅在 pending 邀请期间保留，领取、撤销、过期后清除。密钥轮换时撤销全部 pending 邀请并要求重新邀请。不建立长期 HMAC 账号恢复索引。

**重要：** 以上是目标模型设计，不代表 Auth 删除、匿名化事务或重绑流程已经实现。生产 migration 前必须在隔离环境验证 FK 行为、事务回滚、审计留存和重新绑定安全。

### 4.12 成员暂停/移除、软删除和用户名历史（ADR-P07/P09 已确认）

- 成员被暂停/移除后，失去成员区访问和写作能力；active members 仍可阅读该作者既有已发布文章，保持原 visibility。
- 被移除作者的草稿保留，但作者在非 active 状态下不可访问；管理者不能仅凭 `manage_members` 自动读取他人草稿。后续通过单独获批的 `moderate_content`/内容治理流程处置。
- 成员恢复为 active 后，其本人文章、草稿和修订访问自动恢复，无需数据搬迁。
- 历史已发布文章的作者署名继续展示；注销 profile 使用“已注销成员”tombstone 展示，不泄露原始资料。
- active members 之间可查看公开资料字段白名单：`username`、`display_name`、`avatar_url`、`bio`、`created_at`。认证手机号/邮箱不存入 `profiles`。RLS 使用内部 `profiles.directory_visible` 投影判断目标成员是否 active，避免通过 membership 表 RLS 产生递归或暴露其他成员状态；成员状态变更必须在同一受信任事务中同步更新该字段。
- suspended 成员仍可读取并更新自己的资料，但不能浏览其他成员目录；removed 成员不能更新资料；更新列仅限 `display_name/avatar_url/bio`。
- 软删除文章可由仍为 active 的作者读取和恢复；作者 suspended/removed 期间失去成员区访问，恢复 active 后自动恢复访问。
- username 的历史占用和冷却期仍由 ADR-P11 处理；注销时不得让他人无审查地冒用旧名称。
## 5. 关键 SQL 约束和索引

SQL 参考稿覆盖以下约束：

- `profiles.id` 为稳定业务主键；仅 `profiles.auth_user_id` FK 到 Auth，使用 `ON DELETE SET NULL`；所有业务/审计 FK 指向 `profiles(id)` 并采用 `ON DELETE RESTRICT`。
- username/slug/token hash 唯一索引；`profiles.auth_user_id` 使用非 NULL 部分唯一索引。
- invitation `claimed_at/claimed_by`、`revoked_at/revoked_by` 成对约束，`invitation_id` 唯一。
- membership 的 join_method 与 invitation_id 一致性约束。
- permission code / grant source / 状态枚举 CHECK。
- post 状态、可见性、`published_at` 和 slug 唯一约束。
- comments `(id,post_id)` 唯一与 `(parent_id,post_id)` 复合 FK。
- post_tags/favorites 复合主键。
- author/status/updated、published feed、comments post/time、favorites user/time 等查询与 RLS 索引。

索引要依据实际查询和 `EXPLAIN ANALYZE` 调整，不能仅因“可能有用”无限增加。

### 5.1 数据维护字段约定

只有实际会更新的业务实体保留 `updated_at`：`community_settings`、`profiles`、`community_memberships`、`categories`、`posts`、`comments`，并由数据库触发器维护。邀请状态由 claimed/revoked 字段和 `invitation_events` 记录；权限由 granted/revoked 时间和 permission events 记录；membership events、permission events、invitation events、post_revisions 是追加历史；favorites/post_tags 是关联表。这些不应为“表结构统一”而增加无意义 `updated_at` 列。

## 6. 邀请领取与默认权限事务

### 6.1 领取顺序

1. 新 Auth 用户由 Before User Created Hook 预检有效邀请；已有 Auth 用户不会触发该 Hook。Hook 不消费邀请、不创建 Membership。
2. 两条身份路径都必须完成邮箱 OTP 验证，并调用同一可信邀请领取入口。
3. 可信服务端根据当前 JWT 的 auth.uid() 读取权威 Auth 身份记录和已验证邮箱，不接受请求体提供 email、profile_id、auth_user_id 或 author_id 作为授权依据。
4. 开启单一 PostgreSQL 事务，查找当前 Auth 用户已绑定的 Profile；若没有则创建稳定 Profile。若是管理员移除过的成员，复用原 Profile ID；已主动注销并完成删除/不可逆匿名化的主体不得由旧邀请自动复活。
5. 锁定邀请，校验 token hash、binding_mode、邮箱 HMAC、claimed_at/revoked_at/expired_at 均为空且 expires_at 尚未到期。
6. 条件消费邀请并清除 bound_contact_type/bound_contact_hash；若没有返回行则回滚。
7. 同一事务创建/恢复 active Membership、更新 directory_visible、授予默认 publish_posts，并写入 invitation_events、membership_events 和 member_permission_events。
8. 任意步骤失败全部回滚；并发领取同一邀请最多一个成功。仅有 Auth 身份而没有有效 Membership 的用户不能访问社区数据。
9. 邀请过期 worker、管理员撤销和 HMAC 密钥轮换都必须清除联系方式 HMAC 并写审计；密钥轮换时撤销全部 pending 邀请并要求重新邀请。

### 6.2 并发与重复请求

- 领取使用单条条件 UPDATE；数据库行锁保证竞争请求串行化。
- `community_memberships.invitation_id UNIQUE` 是第二道约束。
- `member_permissions (user_id, permission_code) UNIQUE` 防止重复权限行。
- 幂等重试必须识别“当前 auth user 已通过同一 invite 完成领取”的成功结果，不得把已消耗 token 再交给另一用户。
- Auth 账号可能先于领取事务建立；领取失败时只留下无社区访问权的 Auth 身份，允许同一用户重试或进入受控清理。已有 Auth 用户不能因 Hook 未触发而绕过领取事务。

## 7. 未来自助注册与发布资格

首期 `community_settings.registration_mode='invite_only'`，没有公共注册入口。未来在负责人批准后可切换为 `open`：

1. 新用户通过当时批准的 Auth 流程注册。
2. 建立 `profiles` 和 `community_memberships(join_method='self_registration', status='active')`。
3. 默认**不创建** `publish_posts` 权限行。
4. 新用户仍按产品规则阅读成员文章、评论和收藏。
5. 用户可申请发布权限；管理员审批后 `grant_source='admin_grant'`。
6. 后续若经批准增加资格任务，资格判断服务可用 `grant_source='qualification'` 授权；任务/积分表、阈值、自动授权均必须另立 PRD/ADR。

首期不创建积分、成就、任务、等级等表，不为未来可能的规则提前过度建模。

## 8. RLS、GRANT 与访问矩阵

RLS 仅控制行访问；SQL GRANT 控制角色能否触及对象。两者必须一起设计。首期 `anon` 不获得任何业务表权限；`authenticated` 的访问仍需通过 RLS。

| 表 | anon | authenticated | 写操作权威来源 |
|---|---|---|---|
| profiles | 无 | active member 读取；本人更新安全资料列 | profile provisioning / 本人资料更新 |
| community_settings | 无 | active member 只读必要设置 | 受信任管理后端 |
| invitations | 无 | 无直接访问 | 管理员授权的受信任后端 |
| community_memberships | 无 | 本人只读 | 受信任成员流程 |
| membership_events | 无 | 本人只读 | 受信任成员流程 |
| member_permissions | 无 | 本人只读 | 受信任授权流程 |
| member_permission_events | 无 | 本人只读 | 受信任授权流程 |
| posts | 无 | active member 读成员文章/自己的草稿；有 publish_posts 的作者写自己的文章 | RLS + 受信任服务流程 |
| post_revisions | 无 | 可见文章/作者自己的版本读取；作者写入新版本 | RLS + Repository transaction |
| categories/tags | 无 | active member 只读 | 管理后端/种子 migration |
| post_tags | 无 | 按文章可见性读取；文章作者且有发布权时维护 | RLS |
| comments | 无 | active member 读可见文章评论；评论者维护自己的评论 | RLS |
| favorites | 无 | 仅本人读取、添加、删除 | RLS |

### 8.1 必须覆盖的授权逻辑

- 读取成员文章：当前 `auth.uid()` 对应 membership 必须 `active`。
- 读取草稿：必须是文章作者；管理员不因 `manage_members` 自动看到草稿。
- 创建/编辑/发布：必须 active member + `publish_posts` + `author_id = auth.uid()`。
- 无发布权用户不能通过 REST/RPC/伪造字段/直接请求写入文章。
- 更新策略必须同时检查旧行 `USING` 和新行 `WITH CHECK`，防止伪造 author_id、移交文章或修改 visibility。
- 收藏只允许用户写自己的 `user_id`，SELECT 只允许本人；不可让管理员通过 RLS 宽泛策略查看。
- 邀请领取、成员状态、权限授予及撤销不可由浏览器直接改表。

### 8.2 受信任函数注意事项

参考 SQL 不引入 `SECURITY DEFINER` 授权函数。邀请领取、管理员权限授予等若必须使用 RPC，应把它们放在受控 schema，严格检查 `auth.uid()` / actor capability、固定 `search_path`、最小化 EXECUTE grants，并做专门安全评审。不要用可被用户修改的 `user_metadata` 作为授权依据；JWT 自定义权限声明可能在刷新前不即时生效，因此数据库表中的当前权限记录应作为事实源。

## 9. 数据迁移与旧模型映射

当前本地演示模型不能直接作为云端 schema：

| 当前字段/结构 | 目标结构 | 迁移说明 |
|---|---|---|
| local `users.id` / Auth user | `profiles.id`（稳定业务主体）+ `profiles.auth_user_id`（可空的 Auth 身份映射，FK 指向 `auth.users.id`） | 业务数据统一关联 `profiles.id`；Auth UUID 仅用于认证映射，不作为业务主体 ID；新 profile UUID 与旧本地 ID 不同；不导入密码或旧会话 |
| local `role=user/editor/admin` | membership + member_permissions | 不直接映射为生产能力；邀请默认 `publish_posts`，管理员能力须单独引导 |
| local `password` | Auth provider | 不迁移明文/旧密码 |
| `following[]` / `followers[]` | 首期不迁移 | 关注不在首期范围 |
| Post embedded `author` | `posts.author_id` | 必须让用户确认文章归属；禁止相信导入 JSON 的作者身份字段 |
| `tags[]` | `tags` + `post_tags` | 去重、规范 slug 后迁移 |
| `likes[]` | 不迁移为点赞表 | 点赞不在首期范围 |
| `comments[]` | `comments` | 文章和作者归属校验后拆分；父评论约束最多一级 |
| local favorites key | `favorites` | 只有当前登录用户可证明所有权时导入 |
| `scheduled` status | 暂不支持 | 旧定时文章先备份并列出，不能自动变成 published |

所有迁移需先导出备份、预览差异、按用户确认导入、幂等执行、核对数量；成功前保留 localStorage 原数据。

## 10. 验证与开发验收

### 10.1 schema 验收

- 空白隔离数据库能按序执行版本化 migrations。
- 每个 FK/UNIQUE/CHECK 均有违反条件的拒绝测试。
- 两次重复领取同一 invitation 时只有一个 user 成功。
- 失效、过期、撤销和已领取 invitation 都拒绝。
- invite member 有 `publish_posts` 且来源 `invite_default`；self-registration 用户无此权限行。
- 撤销权限后成员仍可读、评论、收藏，但不能创建/编辑文章。

### 10.2 RLS 身份矩阵

至少建立以下测试身份：匿名用户、非成员、active member A（有发布权）、active member B（无发布权）、active member C（有发布权）、suspended member、manager（有 manage_members）、管理员兼作者。覆盖：

- 成员 A 能读成员文章；匿名/非成员/暂停成员不能读。
- A 不能读 B 草稿、不能改 B 文章、不能伪造 author_id。
- 无发布权的 B 不能 INSERT/UPDATE/发布。
- 有发布权的 C 只能创建和更新自己的文章。
- `manage_members` 不自动获得 `publish_posts`。
- 管理员不能读他人 favorites。
- 回复不能跨 post，也不能回复另一条回复（不允许二级回复）。
- 不存在 `anon` 的业务表读取 grant；公开发布关闭时，任何业务入口都无法创建/公开成员内容。

### 10.3 交付门槛

- migration、RLS SQL、测试脚本与 TypeScript types 必须同一 PR 对齐。
- 在隔离项目完成 RLS 正反测试和 Supabase security/performance advisors（若最终采用 Supabase）。
- CI 真实运行 migration 验证和集成测试；不得把 SQL 静态检查描述为数据库验证通过。
- 备份/恢复、账号删除/匿名化、保留期及公开内容策略未定前不得上线真实用户数据。

## 11. 前置条件与实施闸门

1. Supabase 和邮箱 OTP 方向已确定；两个历史 ref 不用于新环境。
2. C1 必须完成新加坡/东京网络比较、目标邮箱送达、Auth/应用限流叠加、微信 fragment、Storage 和 PGroonga POC。
3. C2 必须由法律顾问复核个人信息跨境、注销删除/匿名保留、日志保留和邮件/备份供应商。
4. C1/C2 未通过前不得承载真实个人数据或创建/迁移生产业务数据。
5. DB-10A 静态 .select('*') 清查必须在 CORE-02 前完成；DB-05 负责真实 PostgreSQL 内部列权限与 RLS 交互验证。
6. DB-02/DB-11 必须增加 post_media、moderation events/appeals、通知/outbox、Owner Bootstrap 与恢复手册；未完成真实 migration 和测试前不得声称已实施。

## 12. 参考资料

- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase Securing the Data API](https://supabase.com/docs/guides/api/securing-the-api)
- [Supabase Auth User Management](https://supabase.com/docs/guides/auth/managing-user-data)

## 8.3 分类与标签写入路径

当前 SQL 对 `categories` 和 `tags` 仅向 authenticated 授予 SELECT，是刻意的最小权限，不是漏掉可直接写表的客户端权限。首期分类/标签由受控 seed migration 初始化；作者只能选择现有分类/标签并维护 `post_tags` 关联。新增/改名/停用 taxonomy 必须经单独的 TAX-01 管理任务和受信任操作，不得为了让 UI 可用而向所有 authenticated 授予 INSERT/UPDATE/DELETE。是否增加 `manage_taxonomy` 独立能力，应在 TAX-01 设计时批准。

## 8.4 受信任写入服务与事务边界

邀请生成/撤销/领取、成员状态变更、权限授予/撤销、taxonomy 管理等跨表写操作必须经过受信任写入网关，不允许浏览器直写底表。若最终采用 Supabase，首选候选为 Edge Function 接受并验证用户 JWT，再调用受限数据库事务/RPC；RPC 必须自行检查 actor 的 `manage_members` 等能力，固定 `search_path`、schema-qualified 对象并限制 EXECUTE。任何使用 service-role/secret key 的流程只能运行在服务端密钥环境中，且必须显式验证发起者身份和权限；不能把“用了 service_role”当成权限校验。完整决策见 ADR-T12。

## 8.5 速率限制和滥用防护

首期试用前必须对 Auth OTP、邀请验证失败/领取、邀请创建、评论、收藏和资料更新设置分层速率限制：按 IP、已认证用户和管理者分别限次；邀请 token 高熵不替代限流。管理员未领取邀请应设置可配置上限，创建后必须可撤销；阈值由管理策略/实际服务商能力确定，不在设计稿编造固定数字。超限返回可重试错误，记录聚合审计但不记录明文 token、手机号或邮箱。具体限额属于 ADR/安全配置。

## 8.6 图片与对象存储访问

`avatar_url` 和 `cover_image_path` 应保存对象路径而非永久公开 URL。首期成员头像与 members-only 封面使用 private bucket；读取时由受信任服务端/Storage RLS 验证 active membership 和文章可见性，再发放短时 signed URL。禁止将成员文章封面放入 public bucket 或使用可长期复用的公开 URL。未来 public 内容需独立审查 public asset 发布/复制流程、缓存和搜索索引。最终供应商与 bucket policy 仍待 ADR-T13。

## 8.7 成员资料与隐私

成员目录默认仅向 active members 展示 active members 的公开资料字段（username/display_name/avatar/bio）；不从 Auth 表复制 phone/email，不向其他成员或普通管理员暴露认证凭据。账号注销、资料删除、数据导出、告知与同意、保留例外必须在 PILOT-01 前由负责人和适用法律顾问复核。当前 RLS SQL 将 profile directory 限定为 active-to-active；如果产品希望显示暂停/已移除成员，应新增决策并控制字段范围。

## 13. V1.1 补充数据模型与运维约束

### 13.1 内容治理和媒体记录

- member_permissions.permission_code 增加独立 moderate_content。
- 增加追加式内容治理事件，覆盖 post/comment hidden、restored、appeal submitted、appeal resolved；记录对象、actor、动作、理由、时间和申诉状态。
- 内容隐藏必须通知作者；通知发送失败可重试，但不能回滚已经生效的访问封锁。
- 增加媒体元数据模型（建议 post_media），保存 post/profile 归属、bucket、object_path、mime_type、byte_size、checksum、kind 和创建时间；文件本体在 private bucket。
- 这些实体、RLS、Storage policy 必须由后续 DB-02/DB-11 migration 实施并实测。

### 13.2 搜索、删除和备份

- PGroonga 为中文全文搜索首选；扩展可用性、中文语料和 RLS 隔离验证通过后再启用。
- 普通文章/评论软删除 30 天恢复期；清理任务处理正文、普通修订和无引用媒体。个人信息删除请求按法律复核后的注销流程优先处理。
- 数据库与 Storage 对象分别备份；联合恢复必须在同一恢复点核验文件 hash。
- RPO/RTO 目标均不超过 24 小时，是项目目标而非服务商 SLA。

### 13.3 跨境处理台账

若实际架构构成向境外提供个人信息，需法律顾问确认适用机制。工程系统应支持每个自然年（自 1 月 1 日起）按自然人去重统计，并记录数据类别、处理目的、接收方、区域、数据流向和合规依据；不能用数据库行数或请求量替代人数。
