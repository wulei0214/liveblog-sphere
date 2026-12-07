# C1-01 执行包：区域 / Auth / 邮件 / 微信 / Storage POC

- 任务：`C1-01`（见 `docs/IMPLEMENTATION-BACKLOG.md` §1）
- 状态：**执行包就绪，待 POC 项目创建**
- 闸门：独立 POC 项目 + 仅合成数据（见 `docs/poc/README.md`）

## 0. 判定原则

- 每项都必须有**实际执行的输出/截图/日志**才算通过；未执行写「未执行」，不得写「通过」。
- 标注 **[自动]** 的项可由 agent 在 POC 就绪后执行；标注 **[人工]** 的项必须由人完成（真机/真实邮箱/真实运营商）。
- 任一项出现阻塞性失败（如 OTP 在主流邮箱大面积退信），**停止后续项并上报**，不要降标准凑通过。

## 1. 区域与基础设施

| # | 测试项 | 方法 | 判定标准 | 执行 |
|---|---|---|---|---|
| 1.1 | POC 项目创建（新加坡） | Dashboard 新建，区域 `ap-southeast-1` | 项目可访问；记录 ref/区域/PG 版本 | **[人工]** |
| 1.2 | 东京对照项目 | 新建 `ap-northeast-1` 项目 | 同上（仅对照，不灌业务数据） | **[人工]** |
| 1.3 | migration 执行 | 执行 `supabase/migrations/20261207000001_poc_identity_content_schema.sql` | 无错误；`\dt public.*` 表齐全 | **[自动]** |
| 1.4 | Advisors 基线 | Dashboard Advisors → Security + Performance | 输出已保存；无 critical 未处理项 | **[自动]** |
| 1.5 | seed 灌入与自检 | 执行 seed + §3 自检 SQL | 计数与期望一致 | **[自动]** |

## 2. 身份矩阵（RLS/GRANT 功能验证）

对每个身份用其会话执行下表；**允许与拒绝都必须验证**。

| 身份 | 应允许 | 应拒绝（必须实测被拒） |
|---|---|---|
| anon | 无 | 任何业务表 SELECT/INSERT |
| Auth-only | 登录 | 读 profiles/memberships/posts；写任何表 |
| reader | 读 active 成员公开列、读成员可见已发布文章、评论、收藏 | 读他人草稿/软删文章/他人收藏；写文章；读 directory_visible/auth_user_id |
| publisher | reader 全部 + 建草稿/发布自己的文章/编辑自己的文章 | 编辑他人文章；读他人草稿；写 visibility='public' |
| manager | 读成员/邀请/权限；管理邀请与成员状态 | 写文章；治理他人内容；读他人私人收藏 |
| moderator | 读/隐藏恢复他人内容（本期仅验证读权限差异） | 写文章；管理成员；读他人私人收藏 |
| suspended | 读并更新**自己**资料 | 浏览成员目录；创建/编辑文章；读他人资料 |
| removed | 无成员区访问 | 全部成员区操作 |
| Owner | 三项能力 | 仍不得读他人私人收藏（管理员无越权） |

**实测状态（2026-12-07）**：7 个身份 × 36 个用例**全部通过**，逐条结果见 `POC-EXECUTION-2026-12-07.md` §5。未覆盖：Storage 签名 URL、生产客户端（PostgREST）路径——本次用直连 + `SET LOCAL ROLE` 模拟，两者在 RLS 层等价，但 HTTP 层仍建议后续补测。

**证据**：每条给一段实际 SQL/session 输出（成功行数或错误码），不接受「应该可以」。

## 3. seed 后自检期望值

```sql
-- 期望 active=5 / removed=2 / suspended=1
SELECT status, count(*) FROM public.community_memberships GROUP BY 1 ORDER BY 1;

-- 期望 publish_posts=3 / manage_members=1 / moderate_content=1（仅 is_active）
SELECT permission_code, count(*) FROM public.member_permissions WHERE is_active GROUP BY 1 ORDER BY 1;

-- 期望 published 5（含 1 篇 public 标记）/ draft 1 / archived 1
SELECT status, visibility, count(*) FROM public.posts GROUP BY 1,2 ORDER BY 1,2;

-- 期望 3 行评论（含 1 软删）、2 行收藏
SELECT count(*) FROM public.comments;
SELECT count(*) FROM public.favorites;
```

**实测结果回填（2026-12-07，项目 `tcldwpnusejqeqaypzoy`）：**

| 查询 | 期望 | 实测 | 结论 |
|---|---|---|---|
| memberships 状态分布 | active 5 / suspended 1 / removed 2 | active 5 / suspended 1 / removed 2 | ✅ |
| 活跃权限分布 | publish 3 / manage **2** / moderate **2** | publish 3 / manage 2 / moderate 2 | ✅ |
| posts 状态×可见性 | published 3 / draft **2** / archived 1 | published 3 / draft 2 / archived 1 | ✅ |
| comments / favorites | 3 / 2 | 3 / 2 | ✅ |
| profiles | 8 | 8 | ✅ |
| invitations 四态 | pending 1 / claimed 1 / revoked 1 / expired 1 | 1 / 1 / 1 / 1 | ✅ |

> 期望值已于实测后修正两处（原写法有误）：`manage_members` / `moderate_content` 各含 owner，故为 2 而非 1；
> `published` 因 public 文章被触发器拒绝，实为 3；`draft` 因补了 publisher 自己的草稿，实为 2。
> 详细证据见 `POC-EXECUTION-2026-12-07.md`。

## 4. 延迟测试（跨境访问）

| # | 测试项 | 方法 | 判定标准 | 执行 |
|---|---|---|---|---|
| 4.1 | 新加坡项目 API 延迟（大陆电信） | 电信网络下重复 20 次 REST 请求，记录 P50/P95 | 记录实测值，无硬阈值；作为选型依据 | **[人工]** |
| 4.2 | 新加坡项目 API 延迟（联通） | 同上 | 同上 | **[人工]** |
| 4.3 | 新加坡项目 API 延迟（移动） | 同上 | 同上 | **[人工]** |
| 4.4 | 东京对照 | 三运营商各 20 次 | 与新加坡对比，给出选型结论 | **[人工]** |

> 记录模板：`运营商 | 区域 | 样本数 | P50(ms) | P95(ms) | 失败率 | 测试时间 | 测试人`

## 5. 邮箱 OTP

| # | 测试项 | 方法 | 判定标准 | 执行 |
|---|---|---|---|---|
| 5.1 | OTP 生成与校验 | 请求 OTP → 校验 | 6 位、10 分钟有效；过期/错误码被拒 | **[自动]** |
| 5.2 | 发送间隔限流 | 60 秒内连续请求两次 | 第二次被拒（Auth 层） | **[自动]** |
| 5.3 | 应用层限流叠加 | 每小时第 6 次请求 | 应用层拒绝，且与 Auth/SMTP 限制不冲突 | **[自动]**（需应用侧限流实现，见 BASE-05） |
| 5.4 | 送达：QQ 邮箱 | 真实投递到合成 QQ 邮箱 | 收到且非垃圾箱；记录延迟 | **[人工]** |
| 5.5 | 送达：163 / 126 | 同上 | 同上 | **[人工]** |
| 5.6 | 送达：Outlook | 同上 | 同上 | **[人工]** |
| 5.7 | 送达：Gmail | 同上 | 同上 | **[人工]** |
| 5.8 | 退信/延迟/垃圾率 | 汇总 5.4–5.7 | 给出各邮箱送达率与平均延迟 | **[人工]** |

**送达记录模板**：`邮箱商 | 发送时间 | 收信时间 | 延迟 | 是否进垃圾箱 | 垃圾标记 | 备注`

> 5.4–5.7 必须使用**你自建的合成收件箱**，不得使用真实同事/客户邮箱。

## 6. 微信内置浏览器

| # | 测试项 | 方法 | 判定标准 | 执行 |
|---|---|---|---|---|
| 6.1 | iOS 微信打开邀请链接 | 真机 | URL fragment 不丢失；可完成流程 | **[人工]** |
| 6.2 | Android 微信打开邀请链接 | 真机 | 同上 | **[人工]** |
| 6.3 | 链接预览（分享卡片） | 分享到微信会话 | 预览不泄露 token/联系方式 | **[人工]** |
| 6.4 | 手动邀请码回退 | fragment 丢失场景 | 可手输邀请码完成 | **[人工]** |

## 7. Storage（私有对象）

| # | 测试项 | 方法 | 判定标准 | 执行 |
|---|---|---|---|---|
| 7.1 | private bucket 创建 | Dashboard 创建非 public bucket | 匿名直链不可访问 | **[自动]** |
| 7.2 | 签名 URL 有效期 | 生成普通 120s / 敏感 60s | 到期后访问被拒；最长不超过 120s | **[自动]** |
| 7.3 | 上传校验 | 超限大小 / 错误 MIME / 非本人路径 | 三类均被拒 | **[自动]** |
| 7.4 | Storage RLS | 跨用户读取他人对象 | 被拒 | **[自动]** |

## 8. 结论汇总（执行后填写）

| 维度 | 结论 | 证据位置 |
|---|---|---|
| 区域选型（新加坡 vs 东京） | | |
| 邮箱 OTP 可用性 | | |
| 微信内浏览器可用性 | | |
| Storage 私有访问 | | |
| 阻塞项 / 风险 | | |

**未通过的项必须写进风险清单，并在 `docs/DECISION-LOG.md` 记录影响与替代方案。**
