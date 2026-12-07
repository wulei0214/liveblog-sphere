# LiveBlog Sphere 重构实施路线图

- 版本：2.1.0
- 更新日期：2026-12-02
- 决策依据：[DECISION-BASELINE-V1.1.md](DECISION-BASELINE-V1.1.md)
- 权威开发分支：main
- 当前记录基线：main@4fbb0fda153eece963eb975773f7ac74f332357b；PR #5 合并后必须更新为实际新 SHA

> main 是唯一正式开发基线。PR 分支是审查和交付渠道；PR #5 完成 V1.1 验收后应合并至 main，再以合并后的 main 作为后续开发起点。

## 1. 当前实现基线

- React 18 + TypeScript + Vite + React Router。
- Repository 封装部分文章与用户数据，主数据源仍为 localStorage/sessionStorage。
- DEV 本地演示认证；固定验证码和演示管理员凭据仅用于 localhost。
- 当前没有正式 Supabase migrations，也没有经过真实数据库验证的业务 schema/RLS。
- User/Post 类型在 databaseSchema.ts、Post.ts、repositories/user/types.ts、integrations/supabase/types.ts 等位置存在重复和不一致。
- 两个历史 Supabase ref 不用于新环境；目标是独立 POC 与 Production 项目。

## 2. 已确认产品与架构规则

1. 首期邀请制，不开放公开社区注册；Auth 身份不自动获得 Membership。
2. 新 Auth 用户由创建 Hook 预检；已有 Auth 用户不触发创建 Hook，也必须走同一邀请领取事务。
3. 受邀成员默认获得 publish_posts；manage_members 与 moderate_content 独立。
4. 已发布文章默认仅 active members 可见；公开发布关闭。
5. 收藏仅本人可见；首期不增加点赞、关注和私信。
6. 主动注销默认删除本人内容；用户可主动选择部分已发布内容不可逆匿名保留，需法律审查。
7. 普通文章/评论软删除 30 天；每篇最近 20 份修订；一级分类 + 多标签；不支持 scheduled。
8. 正文只自动加载站内私有媒体；PGroonga 为中文搜索首选。
9. POC 与 Production 必须为不同 Supabase 项目；POC 仅使用合成数据。

## 3. 修订实施路线

| 阶段 | 目标 | 主要交付 | 进入条件 |
|---|---|---|---|
| Phase 0 | 完成 PR #5 决策基线并进入 main | V1.1 文档一致性、PR 验收、合并并复核 main HEAD | 文档交叉检查和 CI/差异审查通过 |
| C1 | 区域、邮箱 Auth、邮件、Storage、PGroonga POC（前置） | 新加坡首选、东京对照；大陆多网络；OTP；目标邮箱；微信 fragment；Storage/PGroonga | 单独授权创建 POC 项目，仅使用合成数据 |
| C2 | 法律与隐私治理 | 跨境数据流台账、注销删除/匿名保留、日志、邮件/备份供应商法律意见 | 可与只读盘点和本地开发并行；真实数据前必须通过 |
| Phase A | 本地代码和领域层 | BASE-04、CORE-01、Repository DI、DB-10A、CORE-02 | BASE-04 是前置；C1 结果应确认认证/存储方向可行 |
| Phase D | 真实数据库和安全基础 | DB-01～DB-11、RLS、GRANT、transaction RPC、Storage、安全测试 | C1/C2 通过；Production 项目和区域获批 |
| Phase E | 内容云端化和迁移 | CONTENT、MEDIA、SEARCH、MIG、双备份恢复 | 数据库安全矩阵、存储和迁移测试通过 |
| Phase F | 邀请制有限试用 | PILOT-01 | 法律、安全、邮件、备份恢复和运营责任人签署 |

## 4. C1 POC 必测项目

- 新加坡与东京的登录、Auth、API、图片上传和下载延迟；覆盖中国大陆电信、联通、移动。
- OTP 送达 QQ、163、126、Outlook、Gmail；验证退信、延迟、垃圾邮件和 OTP 完成率。
- 应用限流与 Supabase Auth/SMTP 限流叠加；不能只测试前端倒计时。
- 新 Auth 用户 Hook 预检、已有 Auth 用户登录后领取邀请的共同事务逻辑（在隔离环境模拟/验证）。
- 微信 iOS/Android 内置浏览器 fragment、链接预览、手动邀请码回退。
- Private Storage、签名 URL 和访问控制。
- PGroonga 扩展支持、中文/混合语料质量、索引更新与 RLS 搜索隔离。

## 5. Phase A 强制内部顺序

1. BASE-04：以执行时最新 main SHA 盘点类型、引用方、Repository、路由、测试、CI 和实验模块调用链。
2. CORE-01：统一 Profile、Membership、Invitation、MemberPermission、Post、Comment、Favorite；DTO/Row 分离。
3. CORE-01A：Repository 依赖注入，例如 createPostRepository(storage)，消除全局 localStorage 捕获。
4. DB-10A：全仓清查 Supabase .select('*')，包括 AuthContext.tsx 三处已知调用（L41/L59/L103，BASE-04 盘点结论见 `docs/BASELINE-INVENTORY.md`）；改为显式字段白名单。必须先于 CORE-02。
5. CORE-02：定义 Repository 契约、本地 adapter 和 contract tests。
6. INV-01/MEMBER-01/PERM-01：本地只表达领域状态、界面状态和功能契约，不模拟邀请并发消费或数据库安全。

## 6. 本地模拟的安全边界

本地 adapter 可以验证：
- Invitation/Membership/Permission 类型和状态表示。
- Repository 请求/响应/错误合同。
- 应用状态机可预测转换。
- 组件在 active/suspended/removed、有无 publish_posts 时的显示行为。

本地 adapter 不能证明：
- 邀请凭证只能成功消费一次、并发领取原子性。
- 伪造 author_id 会被服务端拒绝。
- 越权读取草稿会被 RLS 阻断。
- 暂停/移除成员的旧会话被服务端封锁。
- RLS、GRANT、Storage policy、邮件送达或备份恢复正确。

本地测试报告必须明确标注为功能/契约测试，而非安全验证。

## 7. 当前禁止事项

- 禁止使用两个历史 Supabase ref 作为 POC/Production 环境；未经授权禁止创建、连接或写入云资源。
- 禁止 POC 和 Production 共用项目；POC 禁止承载真实个人数据。
- 禁止公开注册、公开发布或匿名读取成员文章作为首期默认行为。
- 禁止以 user_metadata、localStorage role 或前端路由守卫作为生产授权。
- 禁止自动加载任意外链图片或由服务器盲目抓取 URL。
- 禁止登录、同步、导入、退出或账号切换自动清空/覆盖 localStorage。
- 禁止将本地邀请模拟描述为安全可用。
- 禁止把未执行的测试、migration、POC 或备份恢复演练写成通过。
- 禁止删除 Heard、音乐、微博或新闻源码，除非先完成使用链路盘点和负责人批准；摘除用户可见路由前先完成路由/依赖盘点。

## 8. 生产上线硬门槛

- C1 区域、Auth、Custom SMTP、微信邀请、Storage 和 PGroonga POC 通过。
- C2 法律顾问完成跨境数据、注销删除/匿名化、日志和供应商/备份接收方审查。
- DB-05 真实 PostgreSQL RLS/GRANT 身份矩阵通过；DB-09 current_profile_id ACL/Advisors 通过。
- Owner Bootstrap/带外恢复、内容治理通知/申诉、邮件监控、DB+Storage 联合恢复演练完成。
- 用户导出/删除和 90 天迁移支持方案可运行；不自动清空 localStorage。

## 9. 入口任务

- 正式文档基线：PR #5 → 审核 → 合并 main。
- 只读代码盘点：BASE-04。
- 平台验证：C1-01/C1-02；合规治理：C2-01。
- 本地开发：CORE-01 → CORE-01A → DB-10A → CORE-02。
- 真实数据库：C1/C2 通过后进入 DB-01～DB-11。
