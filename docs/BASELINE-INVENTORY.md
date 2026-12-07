# LiveBlog Sphere 基线盘点（BASE-04 交付物）

- 任务编号：BASE-04（见 `docs/IMPLEMENTATION-BACKLOG.md` §1）
- 盘点基线：Git `main`，HEAD `bf041e122c2360833137bface4b5445a50fbf729`（已用 `git rev-parse HEAD` 核实）
- 盘点方式：只读静态盘点（Node 脚本全量遍历 `src/` 下 `.ts/.tsx/.js/.jsx` 的跨行正则 + 逐文件人工阅读，避免行式 grep 漏掉跨行写法）；测试总数经实跑 `npm test` 确认
- 证据格式：`文件:行号`；所有结论以执行时文件为准
- 性质：**只读盘点交付物，不宣称任何改造已完成**；本文结论作为 CORE-01 / CORE-01A / DB-10A / CORE-02 与「实验模块路由隔离」决策的输入

本文由两份盘点材料合并而成：

- 第 1 章：运行时盘点（select 清查、路由、实验模块可达性、测试与 CI、文档偏差）
- 第 2 章：类型定义盘点（5 套模型冲突）
- 第 3 章：复核方式（可重现）

---
# 第 1 章 运行时盘点

### 0. 结论摘要

| # | 结论 | 关键证据 |
|---|---|---|
| 1 | `src/` 下 `.select(...)` 调用**恰好 3 处，全部在 AuthContext.tsx**，均为 `select('*')`，均查 `profiles` 表 | `src/contexts/AuthContext.tsx:41,59,103` |
| 2 | **不存在第 4 处**；另有 3 处 `supabase.from('profiles')` 是 `.update()` 而非 `.select()`，易被误计 | `SetupNickname.tsx:36-42`、`NicknameForm.tsx:38-44`、`ProfileSetupForm.tsx:83-91` |
| 3 | 路由共 **15 条**（含 1 条通配兜底），**全部无路由守卫**（无 `ProtectedRoute`/`RequireAuth` 任何实现） | `src/App.tsx:28-42` |
| 4 | **Music / Heard 有完整导航入口，MusicLoginQQ 无任何指向它的链接**，且 `Music.tsx` 的登录按钮指向一个不存在的路径 `/music/login-qq` | `DesktopNav.tsx:17-26`、`MobileMenu.tsx:26-35`、`Music.tsx:75`、`App.tsx:41` |
| 5 | **NewsSlider、MusicEmbed 均为 0 引用死组件**；WeiboComponent 仅被 Heard 引用 | `NewsSlider.tsx:193`、`MusicEmbed.tsx:259`、`Heard.tsx:11,45` |
| 6 | 测试仅 **3 文件 / 13 用例**，全部为纯函数（`node --test`，无 DOM）。`src/repositories/` 22 个文件中仅 1 个被测；**AuthContext.tsx 与全部权限判断逻辑测试覆盖为 0** | `tests/*.js`、`package.json:11` |
| 7 | CI 只对 **base=main 的 PR** 和 **push 到 main** 触发，其他分支为 base 的 PR 完全不跑 | `.github/workflows/ci.yml:3-8` |
| 8 | **V1.1 文档记载「两处」select 调用，实际 3 处**，DB-10A 清查范围被低估 | `ARCHITECTURE.md:169`、`IMPLEMENTATION-BACKLOG.md:39`、`REFACTOR-ROADMAP.md:59` |

---

### 1. `.select('*')` 全清查

#### 1.1 清查结果：3 处，无遗漏

遍历 `src/` 全部 **144** 个源文件（`.ts/.tsx/.js/.jsx`），跨行匹配 `\.select\s*\(`，命中总数 **3**，集中在单一文件：

| # | 文件:行号 | 表 | 查询形态 | 所在函数 | 业务场景 |
|---|---|---|---|---|---|
| 1 | `src/contexts/AuthContext.tsx:41` | `profiles` | `.select('*').eq('id', …).single()` | `onAuthStateChange` 回调（L36 起） | 登录态**变更**时（登录/登出/令牌刷新）拉取用户资料，回填 `user` |
| 2 | `src/contexts/AuthContext.tsx:59` | `profiles` | `.select('*').eq('id', …).single()` | `fetchInitialSession`（L53 起） | 页面**首屏**读取已有 session 后拉取资料，回填 `user` |
| 3 | `src/contexts/AuthContext.tsx:103` | `profiles` | `.select('*').eq('id', …).single()` | `refreshUser`（L95 起） | 资料修改后（昵称/头像/bio）**手动刷新** `user` |

三处代码原文一致，只有 `id` 取值来源不同：

```ts
// AuthContext.tsx:41  → nextSession.user.id
// AuthContext.tsx:59  → initialSession.user.id
// AuthContext.tsx:103 → supabaseUser.id
const { data: profile } = await supabase.from('profiles').select('*').eq('id', <id>).single();
```

#### 1.2 关于「是否有第 4 处」的确定回答

**没有第 4 处。** 三点交叉验证：

1. 跨行正则全量扫描（非行式 grep）结果 = 3；
2. 用 `Select-String` 对 `*.ts/*.tsx/*.js` 全量扫 `select` 关键词，语义为 Supabase 查询的仅 3 行（其余 50 处是 `selectedIds`、`aria-selected`、`<select>` 原生标签、Radix `Select` 组件等无关命中）；
3. 检查 `select` 是否藏在他处：`src/repositories/` 与 `src/lib/database.ts` **完全不使用 Supabase**——它们走 localStorage 自实现仓储（`src/lib/database.ts:12,23` 的 `localStorage.getItem/setItem`），`postQueries.ts` 等查询全是 `db.getAll` 内存过滤（`src/repositories/postQueries.ts:15,40`），因此不存在其他 `.select` 宿主。

#### 1.3 ⚠️ 最易被误计的一处陷阱

`state.supabase.from('profiles')` 在 `src/` 下共 **6 处**（不是 3 处），除上述 3 处 `select` 外，另 3 处是**写操作 `.update()`**，无 `select`：

| 文件:行号 | 调用 | 场景 |
|---|---|---|
| `src/components/profile/SetupNickname.tsx:36-42` | `.from('profiles').update({...}).eq('id', userId)` | 设置昵称页提交 |
| `src/components/auth/NicknameForm.tsx:38-44` | `.from('profiles').update({...}).eq('id', supabaseUser.id)` | 登录后昵称表单 |
| `src/components/profile/ProfileSetupForm.tsx:83-91` | `.from('profiles').update({...}).eq('id', supabaseUser.id)` | 资料完善表单 |

**这 3 处是 DB-10A「显式列白名单」同样需要处理的写侧风险**（`update` 的字段虽已显式，但 `.select('*')` 的读侧问题与它们无关）。若用「搜 `supabase.from`」代替「搜 `.select`」，会得出 6 处的错误结论。

#### 1.4 一个关键运行期事实（影响 DB-10A 的实际紧迫度）

三处 `select('*')` **在 Vite dev 模式下根本不会执行**：`AuthContext.tsx:19-34` 先判断 `import.meta.env.DEV`，为真时直接走本地用户同步（`getCurrentUser()`）并 `return`，根本不会注册 `supabase.auth.onAuthStateChange`（L36）与 `fetchInitialSession`（L68）。`refreshUser` 同样在 L96-100 提前返回。

结论：**这 3 处仅在 production build 下生效**，本地跑 demo 无法暴露其列权限问题，DB-10A 的验证必须依赖构建态或真实 Supabase 项目。

#### 1.5 附：全仓无网络请求

`src/` 下 `fetch(` / `axios` / `XMLHttpRequest` 命中数均为 **0**。也就是说当前"Supabase 调用"除 AuthContext 外没有任何真实网络通路，全站数据来自 localStorage。这与 `docs/IMPLEMENTATION-BACKLOG.md:14` 的「本地 adapter 只能验证领域状态」定位一致。

---

### 2. 路由清单

`src/App.tsx:28-42`，共 15 条（含 1 条通配）。**无任何路由级鉴权包裹**——`<Routes>` 下全是裸 `<Route>`，没有 `ProtectedRoute`/`RequireAuth`/`PrivateRoute` 任何实现（全仓检索 0 命中）。

| # | 路径 | 组件 | 源码行 | 守卫 |
|---|---|---|---|---|
| 1 | `/` | `Index` | `App.tsx:28` | 无 |
| 2 | `/login` | `Login` | `App.tsx:29` | 无 |
| 3 | `/auth-phone` | `AuthPhone` | `App.tsx:30` | 无 |
| 4 | `/admin-login` | `AdminLogin` | `App.tsx:31` | 无 |
| 5 | `/admin` | `AdminDashboard` | `App.tsx:32` | 页内 effect 重定向（`AdminDashboard.tsx:46`） |
| 6 | `/profile-setup` | `ProfileSetup` | `App.tsx:33` | 无 |
| 7 | `/set-nickname` | `SetNickname` | `App.tsx:34` | 无 |
| 8 | `/post/:id` | `Post` | `App.tsx:35` | 无 |
| 9 | `/create` | `Create` | `App.tsx:36` | 页内 effect（`Create.tsx:27`） |
| 10 | `/edit/:id` | `Edit` | `App.tsx:37` | 无 |
| 11 | `/profile/:id` | `Profile` | `App.tsx:38` | 无 |
| 12 | `/music` | `Music` | `App.tsx:39` | 无 |
| 13 | `/heard` | `Heard` | `App.tsx:40` | 无 |
| 14 | `/music-login-qq` | `MusicLoginQQ` | `App.tsx:41` | 无 |
| 15 | `*` | `NotFound` | `App.tsx:42` | 兜底 |

**死路由链接（指向未注册路径）**：

| 链接位置 | 指向 | 实际情况 |
|---|---|---|
| `src/components/navbar/MobileMenu.tsx:116` | `/users` | **无此路由**（`App.tsx` 全文无 `users`），点击落入 `*` → `NotFound`。这是**死链**，但 `src/components/profile/UsersList.tsx` 本身**不是**死组件——它经 `Profile.tsx:14,117` → `ProfileTabs.tsx:6,46,53` 正常挂载在 `/profile/:id` 的「用户」标签页 |
| `src/pages/Music.tsx:75` | `/music/login-qq` | **无此路由**，真实路由是 `/music-login-qq`（`App.tsx:41`），点击落入 `*` → `NotFound` |

---

### 3. 实验模块可达性（重点）

#### 3.1 三页面可达性总表

| 页面 | 路由 | 从导航可达？ | 从其他页面可达？ | 实际用户路径 |
|---|---|---|---|---|
| `Music` | `/music`（`App.tsx:39`） | ✅ 桌面 + 移动 | ✅ 登录成功回跳（`MusicLoginQQ.tsx:49,79`） | 导航「音乐」直接进入 |
| `Heard` | `/heard`（`App.tsx:40`） | ✅ 桌面 + 移动 | — | 导航「听闻」直接进入 |
| `MusicLoginQQ` | `/music-login-qq`（`App.tsx:41`） | ❌ **无任何导航项** | ❌ 唯一入口是一条**错误路径**（`Music.tsx:75`） | **仅能手输 URL 到达** |

#### 3.2 导航组件追踪（逐个文件）

`Navbar` 由 4 个子组件拼装（`src/components/Navbar.tsx:13-16`）：`NavbarBrand`、`DesktopNav`、`UserMenu`、`MobileMenu`。

| 组件 | 是否含音乐类入口 | 证据 |
|---|---|---|
| `DesktopNav.tsx` | ✅ 有「音乐」`/music`、「听闻」`/heard` | `DesktopNav.tsx:17-26`（`navLinks` 数组）；`:30-36` 仅追加管理员 `/admin` |
| `MobileMenu.tsx` | ✅ 有「音乐」`/music`、「听闻」`/heard` | `MobileMenu.tsx:26-35`；`:102-124` 管理员段仅 `/admin`、`/users` |
| `UserMenu.tsx` | ❌ 无音乐入口 | 仅 `/admin`(L45)、`/profile/:id`(L51)、`/profile-setup`(L56)、`/login`(L67) |
| `NavbarBrand.tsx` | ❌ 仅 Logo | — |

**关键点：`DesktopNav` 与 `MobileMenu` 这两个导航源里，全仓库没有任何一项指向 `/music-login-qq`。** 对 `/music-login-qq`、`music-login-qq` 两个字符串做全仓检索，唯一命中是路由注册本身 `App.tsx:41`，零个 `<Link>`/`navigate()` 指向它。

#### 3.3 MusicLoginQQ 的完整用户到达路径分析（V1.1 路由隔离的关键结论）

普通用户从真实界面出发，**唯一**能看到"QQ 音乐登录"按钮的地方是 `/music` 页面：

```
导航栏「音乐」(/music)  →  Music.tsx:135-137 「QQ音乐登录」按钮
                        →  handleLogin() 执行 navigate('/music/login-qq')   [Music.tsx:74-76]
                        →  /music/login-qq 无匹配路由
                        →  落入 App.tsx:42 的 "*" → NotFound 页面
```

**即：从 UI 出发，用户在 `/music` 点"QQ音乐登录"得到的是 404，永远到不了真正的 `MusicLoginQQ` 页面。**

`MusicLoginQQ` 的实际可触达方式只有两种：

1. **手工在地址栏输入 `/music-login-qq`**（`App.tsx:41`）——不需要任何登录、不需要任何权限，**未登录匿名用户直接可见**；
2. 该页自带的 `handleQuickLogin`（`MusicLoginQQ.tsx:66-87`）在页内自我跳转 `navigate('/music')`，但前提是已经在该页。

补充：`MusicLoginQQ` 页面渲染时不校验 `user`（`MusicLoginQQ.tsx:18-60` 全文无 `useAuth`），因此**它既不要求本站登录，也不需要 admin 角色**。

#### 3.4 ⚠️ 该页面的安全性质（对 V1.1「实验模块路由隔离」的影响）

`MusicLoginQQ` 是一个**收集 QQ 号 + QQ 密码的模拟登录页**：

| 事实 | 证据 |
|---|---|
| 表单收集 QQ 号 | `MusicLoginQQ.tsx:120-126`（`type="text"`，`id="qqId"`） |
| 表单收集 **QQ 密码** | `MusicLoginQQ.tsx:130-138`（`type="password"`，`id="password"`） |
| **密码变量 `password` 从未被使用** | `loginToQQMusic(qqId)` 只传 qqId（`MusicLoginQQ.tsx:40`）；`loginToQQMusic` 签名只有 `qqId: string`（`qqMusicService.ts:177`）；全文件 `password` 仅出现在 L21 声明与 L135-136 绑定 |
| 登录实现是纯模拟 | `qqMusicService.ts:177-190`：只往 localStorage 写 `mock_qq_token_<qqId>`，无任何网络请求（全仓 `fetch`/`axios` = 0） |
| 密码输入框无 `autoComplete="off"` 等收敛 | `MusicLoginQQ.tsx:131-137` 仅有 `type/value/onChange` |

**三点必须写进 V1.1 结论：**

1. 该页**没有任何"实验模块"隔离手段**（无 feature flag、无环境判断、无权限门、无路由守卫），且路径可被匿名直访；
2. 它**通过 UI 事实上不可达**（唯一的链接是错的），但**通过 URL 完全可达**——这是最危险组合：常规巡检点不到、扫码/分享/爬虫能进；
3. 虽然密码字段在代码里未被取用（无外发通路，`fetch`=0），但**页面外观与文案（`MusicLoginQQ.tsx:167-169` "登录即表示您同意相关服务条款和隐私政策"）会让用户相信自己在向真实 QQ 提交凭据**。路由隔离要解决的首要不是"功能不该存在"，而是"不能让用户以为自己在输入真实密码"。

#### 3.5 WeiboComponent / NewsSlider / MusicEmbed 引用情况

| 组件 | 定义处 | 被引用处 | 引用数 | 判定 |
|---|---|---|---|---|
| `WeiboComponent` | `WeiboComponent.tsx:15`（`export default` L198） | `src/pages/Heard.tsx:11`（import）、`:45`（渲染） | **1** | 活着，挂载在 `/heard` |
| `NewsSlider` | `NewsSlider.tsx:139`（`export default` L193） | **无** | **0** | **死组件**，仅自身声明 |
| `MusicEmbed` | `MusicEmbed.tsx:11`（`export default` L259） | **无** | **0** | **死组件**，仅自身声明 |

`NewsSlider`、`MusicEmbed` 内部只有 mock 数据（`NewsSlider.tsx:16` `mockNewsData`、`MusicEmbed.tsx:13` `useState([...])` 硬编码歌单），无数据源依赖，属纯展示残留。

> 注意：`Heard.tsx:38` 页面标题写的是「微博」而非"听闻"，与 `DesktopNav.tsx:24` 的导航名「听闻」不一致，属命名遗留，不影响可达性。

---

### 4. 测试与 CI

#### 4.1 测试文件逐项明细

`tests/` 下仅 **3 个文件**，用例总数 **13**，实测 `npm test` → `tests 13 / pass 13 / fail 0`（已在干净工作区实跑确认）。

| 测试文件 | 用例数 | 被测目标（`src/` 路径） | 用例内容 |
|---|---|---|---|
| `tests/favorites.test.js` | **3** | `src/lib/favorites.js`（L3 import） | L13 收藏增删+持久化；L22 多用户隔离；L30 损坏数据/无效参数不崩 |
| `tests/postInitializationPolicy.test.js` | **5** | `src/repositories/postInitializationPolicy.js`（L3 import） | L5 键不存在→seed；L9 空数组→seed；L13 保留既有条数（含非 5 条）；L19 畸形 JSON→preserve-invalid；L23 非数组 JSON→preserve-invalid |
| `tests/postListUtils.test.js` | **5** | `src/lib/postListUtils.js`（L3 import） | L11 关键词四字段匹配；L17 状态/分类/标签组合筛选；L22 三种排序；L28 分页越界；L37 分页切片与统计 |

合计：3 + 5 + 5 = **13**，与 `docs/CHANGELOG.md:14` 记载的「`npm test` 13/13」**一致，无偏差**。

#### 4.2 覆盖缺口（明确回答"是否为 0"）

| 范围 | 文件数 | 被测文件数 | 覆盖率结论 |
|---|---|---|---|
| `src/repositories/` | **22**（`user/` 下 10 + 顶层 12） | **1**（仅 `postInitializationPolicy.js`） | **基本为 0**：21/22 无任何测试，含 `postRepository.ts`、`userRepository.ts`、`user/queries.ts`、`user/authLogin.ts`、`postMutations.ts`、`postInteractions.ts` |
| `src/contexts/AuthContext.tsx` | 1 | **0** | **覆盖为 0**，且三处 `select('*')` 逻辑零测试 |
| 权限判断逻辑 | 见下 | **0** | **覆盖为 0** |

权限判断逻辑的具体位置（全部无测试）：

| 位置 | 逻辑 |
|---|---|
| `src/repositories/user/queries.ts:14-20` | `getAllUsers()`：非 ADMIN 返回 `[]` |
| `src/repositories/user/queries.ts:35-38` | `isAdmin()` |
| `src/repositories/user/queries.ts:44-47` | `isEditor()`（EDITOR 或 ADMIN） |
| `src/contexts/AuthContext.tsx:115` | `isAdminUser: user?.role === 'admin'` |
| `src/pages/AdminDashboard.tsx:46` | 非 admin 跳转 `/admin-login` |
| `src/pages/AdminDashboard.tsx:51` | 非 admin 时 `setUsers([])` |
| `src/pages/AdminDashboard.tsx:68` | 非 DEV 环境整体 `Navigate to="/"` |
| `src/pages/AdminLogin.tsx:21,36` | admin 已登录则进 `/admin` |
| `src/components/navbar/DesktopNav.tsx:8,30` | `isAdminUser` 决定是否显示后台入口 |
| `src/components/navbar/MobileMenu.tsx:44,102` | 同上 |
| `src/components/PostCard.tsx:39,170`、`src/pages/Post.tsx:23,50,145`、`src/components/post/CommentSection.tsx:15,24,149` | 文章编辑权判断 |

**结构性原因**：`package.json:11` 的测试脚本是裸 `node --test`，没有 jsdom/Testing Library/vitest 配置，因此任何 `.tsx` React 组件与依赖 `localStorage` 全局的模块**在现有基础设施下无法被测试**。这不是"忘了写"，而是当前测试栈的表达能力上限——要覆盖 AuthContext 必须先引入 DOM 环境。

#### 4.3 CI 触发条件

`.github/workflows/ci.yml:3-8`：

```yaml
on:
  pull_request:
    branches: [main]     # L4-5
  push:
    branches: [main]     # L6-7
  workflow_dispatch:     # L8
```

**结论：只有 base 分支为 `main` 的 PR 才会触发 CI，加上 push 到 main 和手动触发。**

这不是"所有 PR 都跑"。任何以功能分支/文档分支为 base 的 PR（例如叠加在 `docs/...` 之上的 PR）**完全不跑 CI**，无任何门禁。这与 `docs/REFACTOR-ROADMAP.md:36` 的验收路径直接相关，也是本章最需要写进 V1.1 运行约束的一条。

CI 实际执行的 4 个门禁（`ci.yml:27-37`）：`npm ci` → `npm test` → `npm run build` → `npm run lint`。注意**没有 `tsc --noEmit` 步骤**，与 `docs/ARCHITECTURE.md:168` 的描述（"每个 PR 执行 `npm ci`、`npm test`、`npm run build`、`npm run lint`"）一致。

---

### 5. 与 V1.1 文档的偏差

#### 5.1 偏差一（实质）：文档说 select 有「两处」，实际有「三处」

| 文档位置 | 原文 | 实际 |
|---|---|---|
| `docs/ARCHITECTURE.md:169` | 「全仓扫描 Supabase `.select('*')`，包括 AuthContext.tsx **两处**已知调用」 | **3 处** |
| `docs/IMPLEMENTATION-BACKLOG.md:39` | 「重点核对 AuthContext.tsx **两处**已知调用（旧审查位置 **L41/L103**，以执行时文件为准）」 | **3 处：L41 / L59 / L103** |
| `docs/REFACTOR-ROADMAP.md:59` | 「包括 AuthContext.tsx **两处**已知调用」 | **3 处** |

**差异细节**：文档把位置锚定在 L41/L103，**漏掉了 L59**（`fetchInitialSession` 内的首屏资料查询）。文档自己留了"以执行时文件为准"的免责，但「两处」这个数量口径会被下游（DB-10A 的任务验收标准）直接继承，导致**清查完成时漏改一处**。

**对 DB-10A 的影响**：任务验收若照抄"两处"标准，L59 会被判定为"已覆盖"而不改，而它恰恰是**页面首屏必走**的路径（生产环境每次刷新都执行，`AuthContext.tsx:53-68`），暴露面比 L103（仅手动刷新触发）更大。

> 附带确认：位置未漂移，L41/L103 与文档记载一致，只有 L59 是新增/漏记。

#### 5.2 偏差二：`docs/ARCHITECTURE.md:14` 称「现有路由需后续盘点」

原文：「| 路由 | React Router 6 | 现有路由需后续盘点，不在本次文档任务中迁移 |」

本次已完成：**15 条路由**，见本文 §2。该条可从"待盘点"更新为"已盘点"，并补记两点文档未预料的事实——**全站 0 个路由守卫**、以及**2 条指向未注册路径的死链**（`/users`、`/music/login-qq`）。

#### 5.3 偏差三：PRD 称实验功能"需核查用途和调用"，实际调用链比文档预设更残缺

`docs/PRODUCT-REQUIREMENTS.md:91`：「音乐、QQ 音乐、微博、新闻等现有实验功能先核查用途和调用，不得仅凭文件名删除」。

核查结果与文档预设的差异：

| 文档预设 | 实际情况 |
|---|---|
| 这些是"实验功能"，隐含"存在且可用" | `NewsSlider`、`MusicEmbed` **0 引用**，从未被任何页面挂载（§3.5） |
| 需核查"调用" | `MusicLoginQQ` **0 个入向链接**，唯一入口路径写错（§3.3） |
| 需核查"用途" | 「QQ 音乐登录」是**收集 QQ 密码但不使用**的模拟页（§3.4） |

`docs/REFACTOR-ROADMAP.md:90` 明确「禁止删除 Heard、音乐、微博或新闻源码，除非先完成使用链路盘点和负责人批准；摘除用户可见路由前先完成路由/依赖盘点」——**本文即该盘点的产出**，可据此走后续批准流程；但请注意：`NewsSlider`/`MusicEmbed` 不是"用户可见路由"的一部分，它们连路由都没进，属纯死代码，是否删除应单独决策而非套用"路由摘除"流程。

#### 5.4 偏差四（轻微）：`REFACTOR-ROADMAP.md:85` 的禁止项与当前实现直接冲突

原文：「禁止以 `user_metadata`、localStorage role 或前端路由守卫作为生产授权」。

当前代码**恰恰就是这么做的**：`role` 存在 localStorage 的 user 对象里（`src/lib/database.ts:12,23` 全量读写），`isAdminUser` 直接取自该对象（`AuthContext.tsx:115`），`/admin` 无路由守卫、靠渲染后的 effect 重定向（`AdminDashboard.tsx:46`）——即**页面先渲染出来再跳走**，存在内容闪现。

这不属于文档错误（文档是在禁止未来这么做），但它说明：**V1.1 该条禁令的"现状基线"是"完全不满足"**，而非"接近满足"。写进 CORE-02 前应明确这是重写而非加固。

#### 5.5 未发现偏差的项（已核实为一致，避免误报）

| 项 | 文档记载 | 实测 |
|---|---|---|
| 测试总数 | `CHANGELOG.md:14` 「`npm test` 13/13」 | ✅ 13/13 通过，一致 |
| CI 步骤 | `ARCHITECTURE.md:168` 「`npm ci`、`npm test`、`npm run build`、`npm run lint`」 | ✅ `ci.yml:27-37` 四条完全对应 |
| 本地数据定位 | `IMPLEMENTATION-BACKLOG.md:14` 「本地 adapter 只能验证领域状态」 | ✅ 全站无 `fetch`/`axios`，纯 localStorage |

---

### 6. 给 V1.1「实验模块路由隔离」的直接输入

按 §3 证据，隔离范围应分三类处理，而非笼统"隔离实验模块"：

| 类别 | 对象 | 现状 | 建议范围 |
|---|---|---|---|
| A. 有导航入口、可正常使用 | `Music`(`/music`)、`Heard`(`/heard`) | 桌面+移动双入口，无守卫 | 需决策：保留（加 flag）/ 从导航摘除 |
| B. **无入口但 URL 可匿名直访** | `MusicLoginQQ`(`/music-login-qq`) | 0 入向链接；匿名可达；收集 QQ 密码 | **最高优先级**：路由应摘除或加环境/权限门，且先修正 `Music.tsx:75` 的错误路径或整段移除该按钮 |
| C. 零引用死代码 | `NewsSlider`、`MusicEmbed` | 无 import、无路由 | 不属路由隔离范畴，走死代码清理决策 |

**必须强调的一条**：`Music.tsx:75` 的错误路径 `/music/login-qq` 在"隔离"语境下是个隐性利好——它意外阻断了 UI 通路；但**绝不可把它当成隔离手段**，因为直访 URL 依然畅通。若只删按钮不改路由，隔离等于没做；若只改路由不删按钮，用户点进去就是收密码页面。

---

### 7. 复核方式（可重现）

本次结论由以下两条命令复核，均可重跑：

```powershell
# 1) 跨行全量扫描 .select( 调用（避免行式 grep 漏跨行写法）
#    脚本位于 F:\DSH\tmp\audit-scan.js，逻辑：递归遍历 src/ 下 .ts/.tsx/.js/.jsx，正则 /\.select\s*\(/g
node F:\DSH\tmp\audit-scan.js

# 2) 实跑测试确认 13/13
cd 'F:\DSH\liveblog-sphere'; npm test
```

补充核验命令（用于确认无守卫、无网络请求、引用计数）：

```powershell
cd 'F:\DSH\liveblog-sphere'
Select-String -Path 'src\**\*.tsx','src\**\*.ts' -Pattern 'ProtectedRoute|RequireAuth|PrivateRoute|RouteGuard'  # 0 命中
Select-String -Path 'src\**\*.tsx','src\**\*.ts' -Pattern 'fetch\(|axios|XMLHttpRequest'                          # 0 命中
Select-String -Path 'src\**\*.tsx','src\**\*.ts' -Pattern 'music-login-qq|music/login-qq'                        # 仅 App.tsx:41 与 Music.tsx:75
```

> 说明：本次盘点为只读操作，未改动任何源码；盘点时工作区除新增盘点材料外为空。

---

# 第 2 章 类型定义盘点（5 套模型冲突）

被盘点的 5 个文件（实际行数）：

| # | 文件 | 行数 | 定义内容 |
|---|---|---|---|
| A | `src/lib/databaseSchema.ts` | 173 | `UserTable` / `PostTable` / `CommentTable` + 另 6 张表（`CategoryTable`/`TagTable`/`SettingTable`/`ActivityLogTable`/`NotificationTable`/`MessageTable`）+ `Tables` 枚举 |
| B | `src/models/Post.ts` | 43 | `Post` / `Comment` |
| C | `src/repositories/user/types.ts` | 46 | `User` / `UserRole` / `UserProfileFormData` |
| D | `src/types/auth.ts` | 27 | `AppUser` / `AuthContextType` |
| E | `src/integrations/supabase/types.ts` | 325 | Supabase `Database`（`profiles` / `posts` / `comments` / `tags` / `categories`） |

### 0. 一句话结论

5 套定义里实际只有 **3 条生效链路**（本地 `User`、本地 `Post`/`Comment`、Supabase `Database`），`AppUser` 挂在认证上下文上做第 4 套投影；而 A 文件里的 `UserTable`/`PostTable`/`CommentTable` **在整个仓库没有任何外部引用者**（`grep 'UserTable|PostTable|CommentTable'` 全仓仅 4 处命中，全在 `src/lib/databaseSchema.ts:13,33,50,59`，其中 `:50` 只是 `PostTable` 内部字段引用 `CommentTable`），是纯手工复制的僵尸类型。真正的破坏不是「谁 import 谁」，而是 **4 套互不约束的手工副本 + 1 套 snake_case 的 Supabase 生成类型**，字段名、嵌套结构、状态枚举三线发散，而 V1.1 目标模型要求的是第 5 种形态（`author_id` + 关联表 + `draft/published/archived`）。

---

### 1. User / Profile 层面

#### 1.1 四个「用户」定义并列

| 字段 | A `UserTable`（`databaseSchema.ts:13-27`） | C `User`（`user/types.ts:21-35`） | D `AppUser`（`types/auth.ts:5-16`） | E `profiles.Row`（`supabase/types.ts:144-154`） |
|---|---|---|---|---|
| `id` | 必填 `string` `:14` | 必填 `string` `:22` | 必填 `string` `:6` | 必填 `string` `:150` |
| `username` | 必填 `:15` | 必填 `:23` | 必填 `:7` | `string \| null` `:153` |
| `password` | **必填 `:16`** | **必填 `:24`** | 无 | 无 |
| `role` | **`string` 必填 `:17`** | **`UserRole?` 可选 `:34`** | **`string?` 可选 `:15`** | 无 |
| `email` | `string?` `:21` | `string?` `:27` | 无 | 无 |
| `phone` | `string?` `:22` | `string?` `:28` | `string?` `:8` | `string \| null` `:151` |
| `avatar` | `string?` `:23` | `string?` `:29` | `string?` `:9` | `avatar: string \| null` `:145` |
| `bio` | `string?` `:24` | `string?` `:30` | `string?` `:10` | `bio: string \| null` `:146` |
| `birthDate` | 无 | `Date?` `:31` | `Date?` `:12` | 无 |
| `following[]` | `string[]?` `:25` | `string[]?` `:32` | `string[]?` `:13` | `string[] \| null` `:149` |
| `followers[]` | `string[]?` `:26` | `string[]?` `:33` | `string[]?` `:14` | `string[] \| null` `:148` |
| `createdAt` | `Date` 必填 `:18` | `Date` 必填 `:25` | `Date?` **可选** `:11` | `created_at: string` `:147` |
| `updatedAt` | `Date` 必填 `:19` | 无 | 无 | `updated_at: string` `:152` |
| `lastLogin` | `Date?` `:20` | `Date?` `:26` | 无 | 无 |
| 表名/实体名 | 「用户表」 | 「用户」 | 「应用用户」 | 「profiles」（公开资料） |

#### 1.2 谁定义了 role？——三处，三种语义

1. **A**：`role: string`（`src/lib/databaseSchema.ts:17`），注释列举 `admin/user/editor`，是**裸字符串**，无枚举约束。
2. **C**：`role?: UserRole`（`src/repositories/user/types.ts:34`），枚举定义在同文件 `:11-15`（`USER/ADMIN/EDITOR`），且**可选**。
3. **D**：`role?: string`（`src/types/auth.ts:15`），又退回**裸字符串**，绕过 C 的枚举。
4. **E**：`profiles` **完全没有 role 列**（`src/integrations/supabase/types.ts:144-154`），也没有 `member_permissions`/`community_memberships` 表（整份 `Database.Tables` 只有 `categories/comments/posts/profiles/tags`，`:11-200`）。

由此产生的实际代码后果：
- 判定走字符串字面量而非枚举：`currentUser.role !== 'admin'`（`src/repositories/postMutations.ts:143`、`src/repositories/postInteractions.ts:131`、`src/repositories/categoryRepository.ts:103`）。
- 判定走枚举：`currentUser?.role !== UserRole.ADMIN`（`src/repositories/user/queries.ts:16`、`src/repositories/user/mutations.ts:17,37,52`）。
- 展示层做双写兼容：`if (role === UserRole.ADMIN || role === 'admin')`（`src/lib/userRoleDisplay.ts:5-7`）——同一语义被迫判两次。
- 生产链路 `role` 恒为 `undefined`：`AuthContext` 把 `profiles` 行直接摊进 `AppUser`（`src/contexts/AuthContext.tsx:41-42,59-60,103-104`），而 `profiles` 无 `role` 列，于是 `isAdminUser: user?.role === 'admin'`（`:115`）永远为 `false`——管理员入口在生产环境失效，且因为 `strict:false`（`tsconfig.app.json:18,21`）编译器不报错。（注：此处「无 role 列」依据仓库内 Supabase 生成类型 `src/integrations/supabase/types.ts:144-154`；线上真实 schema 本次未连接核对。）

#### 1.3 谁定义了 password？——两处，且都是明文

- A：`password: string`（`src/lib/databaseSchema.ts:16`），注释自认「实际应用中应该加密存储」。
- C：`password: string`（`src/repositories/user/types.ts:24`），注释同上。
- 落地为明文常量：`'password123'`（`src/repositories/user/initialization.ts:16`）、`'AdminDemo@123'`（`:32`）、`'local-demo-only'`（`src/repositories/user/authLogin.ts:34`）；登录时直接字符串比对 `candidate.phone === phoneOrAdmin && candidate.password === password`（`authLogin.ts:14`）。
- D、E 均无 password（`src/types/auth.ts:5-16`、`supabase/types.ts:144-154`）——与 V1.1「密码由 Auth provider 管理」一致（`docs/DATABASE-DESIGN.md:102`、`:335`）。

#### 1.4 谁定义了 phone？——三处字段 + 一处凭据语义

- 字段：A `:22`、C `:28`、D `:8`、E `:151`。
- **语义分叉点**：本地模型里 `phone` 是**登录凭据 + 注册唯一键**——注册查重 `users.some((u) => u.phone === phone)`（`src/repositories/user/authRegister.ts:32`）、登录用它匹配（`authLogin.ts:14,29`）、「无密码登录」也用它并在无记录时自动建号（`authLogin.ts:31-40`）。
- V1.1 要求手机号**不复制进 profiles**（`docs/DATABASE-DESIGN.md:102`、`:224`），而 Supabase 生成类型里 `profiles.phone` 仍存在（`src/integrations/supabase/types.ts:151`）——这一列本身就是与目标模型冲突的存量。

#### 1.5 谁定义了 following[] / followers[]？——四处全有，且是双向冗余写

- A `:25-26`、C `:32-33`、D `:13-14`、E `:148-149`（四处齐全）。
- 写入方式是**两个用户的数组互相追加**：关注时同时更新自己 `following` 与对方 `followers`（`src/repositories/user/social.ts:40-48`），取关做对称删除（`:82-90`）。没有任何 `follows` 关联表——`Tables` 枚举里也没有（`src/lib/databaseSchema.ts:151-160`）。
- 读取是 N+1 的 ID 展开：`user.following?.map(id => getUserById(id))`（`src/components/profile/ProfileTabs.tsx:19,22`），计数直接读数组长度（`src/components/profile/ProfileBio.tsx:46,50`）。
- V1.1 明确首期不迁移、不建 follows 表（`docs/DATABASE-DESIGN.md:82`、`:336`）。

#### 1.6 其余语义差异

- **email 归属不一致**：A/C 有 `email`（`:21` / `:27`），D 无，E `profiles` 无；但 UI 照常展示与编辑（`src/components/profile/ProfileBio.tsx:24,27`、`src/components/ProfileEditDialog.tsx:31,52`）。V1.1 要求认证邮箱不进 profiles（`docs/DATABASE-DESIGN.md:102`）。
- **可选性不一致**：`createdAt` 在 A/C 必填、在 D 可选（`:11`）；`role` 在 A 必填、在 C/D 可选。这直接掩盖了「profiles 行喂给 AppUser」时的字段缺失。
- **`birthDate` 只在 C/D 有**（`user/types.ts:31`、`auth.ts:12`），Supabase `profiles` 与 V1.1 目标表（`docs/sql/identity-content-schema-reference.sql:44-62`）都没有该列。
- **A/C 的复制关系**：`UserTable`（A `:13-27`）与 `User`（C `:21-35`）字段几乎逐条对应，仅差 `updatedAt`、`birthDate`、`role` 可选性——说明是一次手工复制后各自漂移。

---

### 2. Post 层面

#### 2.1 三套文章定义对照

| 维度 | A `PostTable`（`databaseSchema.ts:33-53`） | B `Post`（`models/Post.ts:9-29`） | E `posts.Row`（`supabase/types.ts:93-108`） |
|---|---|---|---|
| 作者表达 | **嵌套对象** `author: { id, username }` `:38-41` | **嵌套对象** `author: { id, username }` `:14-17` | **单列** `author_id: string` `:94` |
| 标签 | `tags: string[]` `:44` | `tags: string[]` `:20` | `tags: string[] \| null` `:104` |
| 点赞 | `likes: string[]` `:49` | `likes: string[]` `:25` | `likes: string[] \| null` `:101` |
| 评论 | **嵌套** `comments: CommentTable[]` `:50` | **嵌套** `comments: Comment[]` `:26` | **独立表** `comments`（`:50-91`），文章行内无 comments 字段 |
| 状态 | `'published' \| 'draft' \| 'scheduled'` `:51` | 同左 `:27` | `status: string \| null` `:103`（**无枚举**） |
| 定时 | `scheduledAt?: Date` `:52` | `scheduledAt?: Date` `:28` | 无 `scheduled_at` 列 |
| 正文 | `content` `:36` | `content` `:12` | `content` `:96` |
| 摘要 | `excerpt` `:37` | `excerpt` `:13` | `excerpt` `:98` |
| 分类 | `categoryId?` `:45` | `categoryId?` `:21` | `category_id: string \| null` `:95` |
| 封面 | `image?` `:46` | `image?` `:22` | `image: string \| null` `:100` |
| 阅读时长 | `readTime?` `:47` | `readTime?` `:23` | `read_time: number \| null` `:102` |
| 浏览量 | `views` `:48` | `views` `:24` | `views: number \| null` `:107` |
| 时间戳 | `createdAt/updatedAt: Date` `:42-43` | `:18-19` | `created_at/updated_at: string` `:97,106` |
| 缺失（V1.1 必需） | 无 `slug`/`visibility`/`published_at`/`deleted_at` | 同左（B `:9-29` 亦无） | 同左（E `:93-108` 无 `slug`/`visibility`/`published_at`/`deleted_at`） |

A 与 B 的 `Post` **逐字段同形**（含注释措辞），`CommentTable`（A `:59-68`）与 `Comment`（B `:34-43`）也同形——两套定义零同步机制。

#### 2.2 谁用 author 对象嵌套 / 谁用 author_id

- **嵌套对象**：A `src/lib/databaseSchema.ts:38-41`、B `src/models/Post.ts:14-17`、B 的评论作者 `src/models/Post.ts:37-40`、A 的评论作者 `databaseSchema.ts:62-65`。
- **单列**：E `posts.author_id`（`src/integrations/supabase/types.ts:94`）、`comments.author_id`（`:52`）。
- 业务代码到处按嵌套对象取值：
  - 归属过滤 `post.author.id === userId`（`src/repositories/postQueries.ts:60`）
  - 权限判断 `post.author.id !== currentUser.id`（`src/repositories/postMutations.ts:103,143`、`src/repositories/postInteractions.ts:129-130`）
  - 写文章时把当前用户摊进去 `author: { id: currentUser.id, username: currentUser.username }`（`src/repositories/postMutations.ts:51-54`），评论同理（`src/repositories/postInteractions.ts:87-96`）
  - 样例数据硬编码 `author: { id: '1', username: 'admin' }`（`src/repositories/postSampleData.ts:41-44`）
- V1.1 要求「作者由 author_id 单列表达，不嵌入作者对象」（`docs/DATABASE-DESIGN.md:179`、`:337`），并明确禁止相信导入 JSON 的作者身份（`:337`）。

#### 2.3 谁用 tags[] / likes[] / comments[] 数组

| 结构 | 使用位置（定义 + 写入 + 读取） |
|---|---|
| `tags[]` | 定义 A `:44`、B `:20`、E `:104`；读取 `post.tags.includes(tagId)`（`src/repositories/postQueries.ts:78`）、搜索 `post.tags.some(...)`（`:108`）；写入恒为空数组（`src/pages/Create.tsx:53` 传 `[]`），样例用标签 **ID** 而非 name（`src/repositories/postSampleData.ts:47` `['1','5']`） |
| `likes[]` | 定义 A `:49`、B `:25`、E `:101`；切换点赞直接改数组（`src/repositories/postInteractions.ts:27-38`）、判断 `post.likes.includes(...)`（`:57`）；建文时初始化为 `[]`（`src/repositories/postMutations.ts:62`） |
| `comments[]` | 定义 A `:50`、B `:26`；增删评论都**重写整篇文章**（`src/repositories/postInteractions.ts:98-102,152-156`）；父评论存在性检查 `post.comments.some(...)`（`:83`）；递归删子评论（`:140-149`） |

三者都是「一篇文章一个 JSON 数组」的形态，V1.1 明令「正式表不保存 tags[]、likes[]、comments[]」（`docs/DATABASE-DESIGN.md:179`），并要求关系数据不得嵌在 JSON 里（`:18`）。

#### 2.4 状态枚举：有无 scheduled

| 来源 | 取值 | 证据 |
|---|---|---|
| A | `published / draft / scheduled` | `src/lib/databaseSchema.ts:51` |
| B | `published / draft / scheduled` | `src/models/Post.ts:27` |
| E | **任意字符串**（`string \| null`），无枚举 | `src/integrations/supabase/types.ts:103`；`Enums` 段为空 `:207-209` |
| V1.1 目标 | `draft / published / archived`，**首期不做 scheduled** | `docs/DATABASE-DESIGN.md:173`；CHECK 约束 `docs/sql/identity-content-schema-reference.sql:236` |

`scheduled` 在业务里有真实行为，不是死字段：
- 查询时把到点的 scheduled 就地改写成 published（`src/repositories/postQueries.ts:22-27,43-45`）
- 创作接口带 `status`/`scheduledAt` 参数（`src/repositories/postMutations.ts:29-30,65`）
- 后台列表与筛选把 scheduled 当一等状态（`src/pages/AdminDashboard.tsx:50,75,157`，展示文案 `:27-28` 第三分支即「定时发布」）

即：**代码已实现定时发布，而目标模型明确不要它**（`docs/DATABASE-DESIGN.md:342`「scheduled status 暂不支持，旧定时文章先备份并列出，不能自动变成 published」）。

---

### 3. 对照 V1.1 目标模型：必须废弃 / 必须拆分

依据 `docs/DATABASE-DESIGN.md` §9 迁移映射（`:327-344`）、§4 字段与约束（`:84-237`）与参考 SQL（`docs/sql/identity-content-schema-reference.sql`）。

#### 3.1 必须废弃的字段

| 字段 / 结构 | 现存位置 | V1.1 处置 | 目标形态与证据 |
|---|---|---|---|
| `password` | `databaseSchema.ts:16`、`user/types.ts:24` | **废弃**，不迁移明文或旧密码 | Auth provider 管理，`DATABASE-DESIGN.md:102,335` |
| `role` | `databaseSchema.ts:17`、`user/types.ts:34`、`auth.ts:15` | **废弃**，不得直接映射为生产能力 | 拆 `community_memberships`（active/suspended/removed）+ `member_permissions`（`DATABASE-DESIGN.md:134-159,334`） |
| `following[]` / `followers[]` | 四处：A `:25-26`、C `:32-33`、D `:13-14`、E `:148-149` | **首期不迁移**，不建 follows 表 | `DATABASE-DESIGN.md:82,336`；目标 `profiles` 无此两列（`identity-content-schema-reference.sql:44-62`） |
| `phone` | A `:22`、C `:28`、D `:8`、E `:151` | **不进 profiles**；仅作为 Auth 联系方式 | `DATABASE-DESIGN.md:102,224`；SQL `profiles` 无 phone 列 |
| `email` | A `:21`、C `:27` | **不进 profiles** | 同上（`:102,224`） |
| `birthDate` | `user/types.ts:31`、`auth.ts:12` | 目标模型无对应列，**须废弃或另立 ADR** | SQL `profiles` 字段清单 `:44-62` 无 birth_date |
| `lastLogin` | A `:20`、C `:26` | 废弃（认证侧事件，不进业务资料） | 目标 profiles 字段 `:100`（仅 created_at/updated_at） |
| `Post.author` 嵌套对象 | A `:38-41`、B `:14-17` | **废弃**，改 `posts.author_id` 单列外键 | `DATABASE-DESIGN.md:179,337`；SQL `:229` |
| `Comment.author` 嵌套对象 | A `:62-65`、B `:37-40` | **废弃**，改 `comments.author_id` | `DATABASE-DESIGN.md:194`；SQL `:284` |
| `tags[]` | A `:44`、B `:20`、E `:104` | **废弃**，拆 `tags` + `post_tags` 关联表 | `DATABASE-DESIGN.md:190,338`；SQL `:273-278`（复合主键 `post_id+tag_id`） |
| `likes[]` | A `:49`、B `:25`、E `:101` | **废弃**，不迁移为点赞表，首期无点赞 | `DATABASE-DESIGN.md:82,179,339` |
| `comments[]` 嵌套 | A `:50`、B `:26` | **废弃**，拆独立 `comments` 表 | `DATABASE-DESIGN.md:194,340`；SQL `:281-` |
| `status='scheduled'` + `scheduledAt` | A `:51-52`、B `:27-28` | **废弃**；旧定时文章先备份列出，不得自动转 published | `DATABASE-DESIGN.md:173,342`；SQL CHECK 仅 `draft/published/archived` `:236` |
| `views` | A `:48`、B `:24`、E `:107` | 目标 `posts` 无该列（`identity-content-schema-reference.sql:227-246`），**须废弃或另立计数模型** | 设计未收录，属未决策项 |
| `readTime` / `read_time` | A `:47`、B `:23`、E `:102` | 目标无该列；正文唯一真源为 `content_markdown`，属前端派生量 | `DATABASE-DESIGN.md:169`；SQL `:232` |
| `categories.parent_id` | E `:18` | 首期一级分类，**不设 parent_id** | `DATABASE-DESIGN.md:187` |

#### 3.2 必须拆分到关联表 / 独立表的结构

| 现有结构 | 目标 | 拆分要点与证据 |
|---|---|---|
| 文章内 `tags[]` | `tags` + `post_tags` | 关联表复合主键 `(post_id, tag_id)`，防重复绑定（`DATABASE-DESIGN.md:190`；SQL `:273-278`） |
| 文章内 `comments[]` | `comments` 独立表 | 字段 `id/post_id/author_id/parent_id/content/created_at/updated_at/deleted_at`；回复最多一级且有 `(parent_id, post_id)` 复合外键（`DATABASE-DESIGN.md:194`；SQL `:281-`） |
| 文章内 `likes[]` | **无目标表** | 首期不做点赞（`DATABASE-DESIGN.md:82,339`）；`favorites` 是另一条私有收藏线（`:196-198`，现存于 `src/lib/favorites.js:5-27` 的 localStorage 键 `liveblog:favorites:<userId>`，同样无表） |
| 用户内 `following/followers[]` | **无目标表** | 首期不做关注（`DATABASE-DESIGN.md:82,336`） |
| `role` 单字段 | `community_memberships` + `member_permissions` | 能力独立授予，`manage_members` 不自动带 `publish_posts`（`DATABASE-DESIGN.md:149-159`） |
| （缺失）`favorites` | `favorites(user_id, post_id, created_at)` | `DATABASE-DESIGN.md:196-198` |
| （缺失）`post_revisions` | 修订快照表 | `DATABASE-DESIGN.md:181-183`；SQL `:258-269` |
| （缺失）`slug/visibility/published_at/deleted_at` | `posts` 必备列 | `DATABASE-DESIGN.md:167-177`；SQL `:231,237,238,241` |

#### 3.3 与目标模型冲突但未被任何文档点名的「隐性缺口」

- 三套**文章**定义（A `:33-53`、B `:9-29`、E `posts` `:93-108`）**全部没有** `slug`、`visibility`、`published_at`、`deleted_at`——V1.1 的核心可见性机制（members/public）无从表达（`DATABASE-DESIGN.md:174`）。（注意 `categories.slug` 是分类的 slug，见 E `:19`，与文章 slug 不是同一字段。）
- 4 套**用户/资料**定义（A `:13-27`、C `:21-35`、D `:5-16`、E `profiles` `:144-154`）**全部没有** `auth_user_id`，而它是 V1.1 中业务身份与 Auth 身份的唯一桥（`DATABASE-DESIGN.md:202,206`；SQL `:46`）。
- 4 套用户定义**全部没有** `display_name`（E 只有 `username: string | null` `:153`），目标把 `username` 与展示昵称分离（`DATABASE-DESIGN.md:94-95`）。
- E 的 `status` 是 `string | null` 且 `Enums` 段为空（`:103,207-209`），没有把 CHECK 约束体现在类型层。

---

### 4. 5 套定义之间的 import 耦合

#### 4.1 实际 import 关系（全仓 grep 结果）

```
src/repositories/user/types.ts:5  ──import { Tables } from '../../lib/databaseSchema'──▶ src/lib/databaseSchema.ts
src/integrations/supabase/client.ts:4 ──import type { Database } from './types'──▶ src/integrations/supabase/types.ts
src/contexts/AuthContext.tsx:3 ──import { AuthContextType, AppUser } from '@/types/auth'──▶ src/types/auth.ts
src/contexts/AuthContext.tsx:4-5 ──supabase client + @supabase/supabase-js User──▶ E 的消费侧
src/lib/data.ts:29,53 ──re-export Post/Comment/User──▶ B / C
src/repositories/postRepository.ts:8 ──re-export Post/Comment──▶ B
src/repositories/userRepository.ts:8-9 ──re-export UserRole/User──▶ C
```

结论分条：

1. **唯一一条「定义到定义」的耦合是 C → A**：`src/repositories/user/types.ts:5` 从 `databaseSchema` 导入 `Tables`。但该文件全文没有任何一处使用 `Tables`（仅 `:5` 一处命中），属于**未使用的死导入**；因为 `tsconfig.app.json:19` 关了 `noUnusedLocals`，编译期不报。它带来两个副作用：
   - 类型模块隐式依赖 schema 模块；
   - 而 `databaseSchema.ts` 在模块顶层直接执行 `initializeDatabase()`（`:173`，函数体 `:165-170`），任何 import 它都会触发 `console.log` 副作用。
2. **A 与 B 之间零 import**：`PostTable`/`CommentTable`（A `:33-53,59-68`）与 `Post`/`Comment`（B `:9-29,34-43`）是两份逐字段同形的手工副本，靠人眼同步（对比 §2.1 表）。
3. **A 与 C 之间也只有 `Tables` 一条线**：`UserTable`（A `:13-27`）与 `User`（C `:21-35`）同样是手工副本，`updatedAt`/`birthDate`/`role` 可选性已经漂移。
4. **D 不 import 任何本地模型**，只 import 第三方 `User as SupabaseUser`（`src/types/auth.ts:2`），并把 Supabase SDK 类型直接暴露在上下文契约里（`:21` `supabaseUser: SupabaseUser | null`）。
5. **E 自成一体**：只被 `client.ts:4` 以 `import type` 引入并用于 `createClient<Database>`（`client.ts:12`）；它不知道 A/B/C/D 的存在，命名风格是 snake_case（`author_id/category_id/read_time/created_at`），与本地 camelCase 完全平行。真正的错配发生在赋值处：`AuthContext` 把 `profiles` 行 `{...profile, id}` 直接写进 `AppUser` 状态（`src/contexts/AuthContext.tsx:41-42,59-60,103-104`）。这个赋值之所以能过编译，靠两点：`profiles.username` 是 `string | null`（E `:153`）而 `AppUser.username` 要求 `string`（D `:7`）——因 `strictNullChecks` 关闭（`tsconfig.app.json:18` 的 `strict:false`）而豁免；`created_at/updated_at` 等 snake_case 字段通过对象展开进入，不触发多余属性检查。结果是运行时 `AppUser.createdAt`（D `:11`）恒为 `undefined`，而类型系统全程静默。
6. **A 的类型实体无人消费**：`UserTable`/`PostTable`/`CommentTable` 在全仓只有定义与其内部自引用、没有外部引用（`grep 'UserTable|PostTable|CommentTable'` 仅 4 处命中，全在 `src/lib/databaseSchema.ts:13,33,50,59`）。所以 A 对外部唯一的实际用途是 `Tables` 枚举（`:151-160`），并附带 import 即执行的顶层副作用（`:173`）。

#### 4.2 依赖图（只画定义层）

```
                 ┌──────────────────────────────┐
                 │ A lib/databaseSchema.ts      │
                 │  UserTable/PostTable/...     │  ← 无人使用（除 Tables 枚举）
                 │  initializeDatabase() @:173  │
                 └───────────▲──────────────────┘
                             │ import { Tables }（未使用）:5
                 ┌───────────┴──────────────────┐
                 │ C repositories/user/types.ts │
                 │  User / UserRole             │
                 └───────────▲──────────────────┘
                             │ re-export userRepository.ts:8-9 → data.ts:53
        ┌────────────────────┴─────────────┐
        │ 业务层（Profile/Admin/Repository）│
        └────────────────────▲─────────────┘

  B models/Post.ts（Post/Comment）── re-export ──▶ postRepository.ts:8 ──▶ data.ts:29 ──▶ 业务层
        ↑ 与 A 的 PostTable/CommentTable 手工同形，无 import 关系

  D types/auth.ts（AppUser）──▶ AuthContext.tsx:3 ──▶ 业务层
        └── import { User as SupabaseUser } from '@supabase/supabase-js'  :2

  E integrations/supabase/types.ts（Database）──▶ client.ts:4,12 ──▶ AuthContext / 组件直连
        └── 与 A/B/C/D 零 import；snake_case 与 camelCase 在赋值处对撞
```

依赖方向总体是单向、无循环的（C→A，D→@supabase，E→client）。**问题不是耦合，而是「零耦合的重复」**：4 套本地定义彼此不引用，改一处不会推动另一处，全部靠人工对齐；A 的类型实体无人消费（只以 `Tables` 枚举被真实使用），而真正落库的 E 与业务模型之间没有任何编译期桥接。

---

### 5. 附：可直接引用的证据索引

| 主题 | 关键证据 |
|---|---|
| 明文密码落库 | `src/repositories/user/initialization.ts:16,32`；`src/repositories/user/authLogin.ts:34`；比对逻辑 `authLogin.ts:14` |
| role 三义 | `src/lib/databaseSchema.ts:17`；`src/repositories/user/types.ts:11-15,34`；`src/types/auth.ts:15` |
| 生产环境 role 恒空 | `src/contexts/AuthContext.tsx:41-42,115` + `src/integrations/supabase/types.ts:144-154`（profiles 无 role） |
| 关注双向数组写 | `src/repositories/user/social.ts:40-48,82-90`；读取 `src/components/profile/ProfileTabs.tsx:19,22` |
| author 嵌套取值 | `src/repositories/postQueries.ts:60`；`src/repositories/postMutations.ts:51-54,103,143`；`src/repositories/postInteractions.ts:129-130` |
| likes 数组切换 | `src/repositories/postInteractions.ts:27-38,57` |
| comments 内嵌重写 | `src/repositories/postInteractions.ts:83,98-102,140-149,152-156` |
| tags 存 ID 且从未写入 | `src/repositories/postSampleData.ts:47`；`src/pages/Create.tsx:53`；`src/repositories/postQueries.ts:78` |
| scheduled 有真实行为 | `src/repositories/postQueries.ts:22-27,43-45`；`src/repositories/postMutations.ts:29-30,65`；`src/pages/AdminDashboard.tsx:27-28,50,75,157` |
| V1.1 状态枚举 | `docs/DATABASE-DESIGN.md:173`；`docs/sql/identity-content-schema-reference.sql:236` |
| V1.1 迁移映射表 | `docs/DATABASE-DESIGN.md:327-344`（逐字段 OLD→NEW） |
| V1.1 禁嵌数组 | `docs/DATABASE-DESIGN.md:18,179` |
| V1.1 身份分层 | `docs/DATABASE-DESIGN.md:202-208`；SQL `:44-66` |
| 类型宽松配置 | `tsconfig.app.json:18,19,21`（strict/noUnusedLocals/noImplicitAny 全 false） |
| Supabase ref 现状 | 盘点时（2026-12-07 基线 `bf041e1`）：`client.ts:6` 与 `config.toml:1` 均硬编码 `ppdgfbixivvdpxjhfuva`；仓库 `supabase/` 无任何 migration，schema 未版本化。**该 ref 已暂停超 1 年、Dashboard 无法恢复**。**后续变更（同日，`fix/supabase-env-config`）**：`client.ts` 改为 `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` 环境变量驱动，未配置时回落 `127.0.0.1:54321`（不连云端）；`config.toml` 改为占位 `REPLACE_WITH_POC_PROJECT_REF`；新增 `.env.example` 并把 `.env*` 加入 `.gitignore` |

> 说明：本文只做静态盘点，未执行 `npm run build` / `tsc`；上述「编译期不报错」的判断依据是 `tsconfig.app.json:18,21` 的显式关闭项与逐行代码形态，不构成构建结论。
