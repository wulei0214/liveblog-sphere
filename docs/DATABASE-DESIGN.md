# LiveBlog Sphere 数据库设计说明

- 文档版本：1.1.0
- 日期：2026-11-30
- 状态：目标关系模型已形成；后端平台、Supabase 项目和生产 migration 均未批准/未执行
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
| `bound_contact_type` | text | `email/phone`；具体载体依 ADR-T03 |
| `bound_contact_hash` | text | 规范化已验证主联系方式的 HMAC-SHA-256；pepper 仅在服务端 |
| `expires_at` | timestamptz | 必填；必须晚于创建时间 |
| `claimed_by`, `claimed_at` | uuid / timestamptz | 两者同时为空或同时非空；唯一领取者 |
| `revoked_by`, `revoked_at` | uuid / timestamptz | 撤销者和时间；撤销后不可领取 |
| `note` | text | 可空的内部备注，不放秘密 |
| `created_at` | timestamptz | 创建时间 |

单次使用由唯一约束和条件更新共同保证。领取必须以 `token_hash + claimed_at IS NULL + revoked_at IS NULL + expires_at > now()` 为条件原子更新；并发请求只有一个能获得返回行。

### 4.4 `community_memberships`

| 字段 | 类型 | 规则 |
|---|---|---|
| `user_id` | uuid | PK；FK `profiles(id) ON DELETE RESTRICT` |
| `status` | text | `active / suspended / removed` |
| `join_method` | text | `invitation / self_registration / admin_added` |
| `invitation_id` | uuid | 邀请加入时必填；唯一；其他加入方式必须为空 |
| `joined_at` | timestamptz | 成员关系建立时间 |
| `updated_at` | timestamptz | 更新时间 |

成员表表达当前状态，不删除来保留状态历史。暂停或移除成员时，不自动删除其文章、评论或收藏；具体保留和内容处置策略另行决策。

### 4.5 `member_permissions` 与 `member_permission_events`

当前权限表使用唯一键 `(user_id, permission_code)`，至少支持：

- `publish_posts`：允许创建草稿、编辑自己的文章、发布自己的文章。
- `manage_members`：允许管理邀请、成员状态和发布权限；不自动代表可以查看私人收藏或管理他人文章。

权限来源：`invite_default / admin_grant / qualification / owner_setup / system`。首期实际使用 `invite_default`、`admin_grant`、`owner_setup`。`qualification` 只作为未来来源枚举预留，不表示首期实现了成就系统。

当前状态行保留 `is_active`、`granted_by`、`granted_at`、`grant_source`、`revoked_by`、`revoked_at`、`revoke_reason`。每次授予/撤销同一事务追加到 `member_permission_events`，记录 actor、目标用户、权限代码、动作、来源、原因和时间。事件表不允许客户端 UPDATE/DELETE。

**权限继承规则：** `manage_members` 不自动赋予 `publish_posts`；需要写文章的管理员必须被明确授予 `publish_posts`。首位 Owner/管理员的创建与恢复流程由单独安全任务实施，禁止客户端自助提权。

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
| `deleted_at` | timestamptz | 软删除字段；永久清理策略待决策 |

首期客户端 INSERT/UPDATE 只允许 `visibility='members'`，公开开关关闭时数据库拒绝任何 public 文章。文章作者由 `author_id` 单列表达，不嵌入作者对象。正式表不保存 `tags[]`、`likes[]`、`comments[]`。

### 4.7 `post_revisions`

`id`、`post_id`、`revision_no`、`title`、`content_markdown`、`excerpt`、`changed_by`、`change_note`、`created_at`。`(post_id, revision_no)` 唯一；每次保存或恢复产生新版本，不回写旧快照。最近保留多少个版本尚待负责人确认，不能将“20 个版本”当作批准值。

### 4.8 `categories`、`tags`、`post_tags`

- `categories`：`id/name/slug/description/parent_id/created_at/updated_at`；`parent_id` 自关联；是否允许多级分类在 UI 任务中确认。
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

#### 注销匿名化事务

注销不是一个跨 Auth API 与 PostgreSQL 的单一 ACID 事务，必须采用幂等、可重试的两阶段流程：

1. 验证账号控制权；在数据库事务内将 membership 改为 `removed`、`directory_visible=false`，撤销所有有效 member_permissions 并追加事件。
2. 同一事务将 `display_name` 改为“已注销成员”，清空 `avatar_url` 和 `bio`，设置 `is_anonymized=true` 与 `anonymized_at`；按 ADR-P11 处理 username；保留文章和审计的 profile 外键。
3. 提交 tombstone 事务后，由受信任服务端调用 Auth Admin API 撤销 refresh sessions 并删除 Auth identity；成功后 `ON DELETE SET NULL` 自动解除 `profiles.auth_user_id`。
4. Auth API 失败时，profile 已是 removed/anonymized，RLS 仍阻止成员区访问；记录失败并允许幂等重试。禁止管理员从控制台直接删除 Auth 用户绕过此流程。
5. 已发布文章保留原内容和可见范围，作者署名显示匿名化 tombstone；评论和必要审计记录保留稳定 profile 归属。草稿保留但作者不可访问，后续由获批内容治理流程处置。

#### 联系方式与恢复边界

当前不在 `profiles` 保存邮箱/手机号，也不默认长期保留联系方式 HMAC。若未来需要通过相同联系方式自动找回旧 profile，必须新增独立、受限的身份恢复索引，并先完成隐私告知、保留期限、密钥轮换和删除规则评审（ADR-T15）。在此之前，恢复通过管理员核验/重新邀请的受信任流程完成。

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

1. 用户通过所选 Auth 服务完成身份验证/账号创建；Auth 方式仍待决策。
2. 受信任服务端接收邀请明文 token，只在内存中计算 SHA-256 摘要；日志、URL analytics 和数据库均不记录明文。
3. 开启数据库事务，对邀请执行条件 UPDATE 并 `RETURNING`。若无返回行，说明不存在、已领取、过期或撤销，整个事务失败。
4. 确保 `profiles` 存在（身份 profile provisioning 的具体触发/服务端方式待后续 Auth 决策）。
5. 创建 `community_memberships(status='active', join_method='invitation', invitation_id=...)`。
6. 创建或激活 `member_permissions(permission_code='publish_posts', grant_source='invite_default')`。
7. 同事务写入 `membership_events` 和 `member_permission_events`。
8. 提交事务；失败则回滚 invitation claim、membership 和 permission。用户端可安全重试。

### 6.2 并发与重复请求

- 领取使用单条条件 UPDATE；数据库行锁保证竞争请求串行化。
- `community_memberships.invitation_id UNIQUE` 是第二道约束。
- `member_permissions (user_id, permission_code) UNIQUE` 防止重复权限行。
- 幂等重试必须识别“当前 auth user 已通过同一 invite 完成领取”的成功结果，不得把已消耗 token 再交给另一用户。
- Auth 账号可能先于领取事务建立；领取失败时应允许同一用户重试或进入受控清理流程，不得留下可访问的半成品成员身份。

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

## 11. 前置阻塞

1. **Supabase ref 冲突**：README 记载 `wkywjpjfhpyxffsmmgka`；`supabase/config.toml` 与 `src/integrations/supabase/client.ts` 指向 `ppdgfbixivvdpxjhfuva`。负责人必须核实项目归属、现存数据、环境、区域后再操作。
2. **后端平台未确认**：本设计是 PostgreSQL/Supabase 候选实现；其他托管 PostgreSQL 需重新校对 Auth、RLS、Storage 和事务边界。
3. **登录方式未确认**：手机号、邮箱或组合待决；不能将旧固定 OTP 视为生产流程。
4. **首位 Owner 恢复机制未定**：必须先设计可信初始化和紧急恢复流程。
5. **隐私/删除保留策略未定**：用户注销、内容归属、审计保留、永久删除期限需负责人决策。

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
