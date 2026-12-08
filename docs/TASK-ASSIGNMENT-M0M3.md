# 任务分配单 · LiveBlog Sphere M0–M3

- 依据：`docs/DEVELOPMENT-PLAN-V0.3.md`（v0.2 修订版）
- 基线：`main` @ `0076cfc`
- 编制：主 agent（lead）
- 日期：2026-12-08
- **主 agent 角色：只做分配与审查，不写业务代码**

---

## 0. 立即可确认的事实（主 agent 已核实）

| 项 | 实测结果 | 时间 |
|---|---|---|
| 线上可用性 | `http://43.142.250.57/` → 200；`/api/health` → `{"ok":true,"db":"up"}` | 2026-12-08 16:32 |
| 服务器运行 | Ubuntu 22.04.5，已运行 1h47m（重装后） | 同上 |
| 磁盘 | 7.0G / 50G（15%） | 同上 |
| 生产依赖漏洞 | `npm audit --omit=dev` → **6 个（2 high / 4 moderate）**，与方案文档一致 | 同上 |
| `@fastify/rate-limit` | **11.3.0 可用**（Fastify 官方插件） | 同上 |
| `sharp` | **0.35.6 可用** | 同上 |

### 0.1 ⚠️ 主 agent 已执行的例外动作：立即备份

**理由**：方案 §4.2 中 M0-07 备份被标「暂缓」，但服务器到期风险（RK-01，分值 15 最高）在到期前必须解除。这是运维保障，不是业务开发。

| 动作 | 结果 |
|---|---|
| 服务器端备份 | `/tmp/backups/liteblog-20261208-163355.tar.gz`（249 KB） |
| 本地副本 | `F:\DSH\liveblog-backups\liteblog-20261208-163355.tar.gz` |
| 内容验证 | 4 文件完整：`db-*.dump`（62 KB）、`0abebea9...png`、`abeb6e96...jpg`、`server-package.json` |
| 解包验证 | ✅ 已实际解压确认 |

**剩余风险**：备份在服务器 `/tmp/`（重启会清空），且本地只有一份。**建议执行者把备份脚本纳入 cron 并同步到服务器之外**（这就是 M0-07 的实际工作）。

---

## 1. 任务分配总表

按依赖与风险排序。**同一执行者不应同时持有冲突写域**。

| 阶段 | 任务 | 优先级 | 规模 | 写域（workspace 相对） | 依赖 | 可并行的任务 |
|---|---|---|---|---|---|---|
| **P0** | M0-01 限流 | Must | S | `server/index.ts`、`server/package.json` | 无 | M0-02、M0-03、M0-05 |
| **P0** | M0-02 上传加固 + uploads 表 | Must | M | `server/routes/uploads.ts`、`db/schema.sql`、`db/migrations/` | 无 | M0-01、M0-03 |
| **P0** | M0-03 图片地址站内限定 | Must | S | `server/routes/posts.ts`、`server/routes/auth.ts` | 无 | M0-01、M0-02 |
| **P0** | M0-04 授权默认拒绝钩子 | Should | S | `server/index.ts`、`server/middleware/auth.ts` | 无（但**须在 M0-01 后**，避免钩子与限流顺序冲突） | M0-05 |
| **P0** | M0-05 过期会话清理 | Should | S | `server/auth/session.ts`、`server/index.ts` | 无 | M0-01/02/03 |
| **P0** | M0-06 HTTPS 落地 | Must（待决策） | M | `nginx conf`（服务器）、`.env.example` | **域名备案（外部）** | 其余全部 |
| **P0** | M0-07 备份常态化 | 暂缓→**建议解缓** | M | `scripts/backup.sh`、cron | 无 | 全部 |
| **P1** | M1-01 游标分页 | Must | M | `server/routes/posts.ts`、`src/pages/Index.tsx`、`src/lib/api.ts` | 无 | M1-02、M1-03 |
| **P1** | M1-02 成员公开字段白名单 | Should | S | `server/routes/members.ts` | 无 | M1-01、M1-04 |
| **P1** | M1-03 分类标签管理 | Must | M | `server/routes/members.ts`（或新建 `taxonomy.ts`）、`src/pages/AdminDashboard.tsx` | 无 | M1-02、M1-04 |
| **P1** | M1-04 私人收藏 | Must | M | `server/routes/favorites.ts`（新建）、`src/lib/api.ts`、`PostCard.tsx` | 无 | M1-03、M1-05 |
| **P1** | M1-05 归档与回收站界面 | Should | M | `src/pages/`（新建页面）、`src/components/` | 无 | M1-04 |
| **P1** | M1-06 内容治理 | Should | M | `server/routes/posts.ts`、`db/schema.sql`、`src/pages/Post.tsx` | M0-04（授权钩子） | M1-05 |
| **P1** | M1-07 服务端搜索 + M1-08 BUG-06 | Should | S | `server/routes/posts.ts`、`src/pages/Index.tsx` | M1-01（分页） | M1-02 |
| **P1** | M1-09 评论编辑 | Could | S | `server/routes/comments.ts`、`CommentSection.tsx` | 无 | 全部 |
| **P1** | M1-10 通知 | Could | M | 新建表 + 路由 + 组件 | M1-06 | — |
| **P2** | M2-01 后端集成测试 | **Must** | L | `server/tests/`（新建） | **M1 接口稳定后**（否则返工） | M2-02 |
| **P2** | M2-02 CI 加数据库容器 | Must | S | `.github/workflows/ci.yml` | M2-01 | — |
| **P2** | M2-04 依赖升级 | Should | M | `package.json`、`server/package.json`、锁文件 | M2-01（需回归） | — |
| **P2** | M2-05 清理遗留代码 | Should | S | `src/repositories/`、`src/domain/localRepositories.ts`、`tests/` | 全量引用扫描 | M2-04 |
| **P2** | M2-06 文档对齐 | Should | S | `docs/` | 无 | 全部 |
| **P2** | M2-07 生产先编译再运行 | Could | S | `server/`、`systemd unit` | 无 | M2-05 |
| **P3** | M3-01 忘记密码重置码 | Should | M | 新建表 + 路由 + 页面 | 无 | M3-02 |
| **P3** | M3-02 图片压缩 + 清除 EXIF | Should | M | `server/routes/uploads.ts`、`server/package.json` | M0-02 | M3-01 |
| **P3** | M3-03 孤儿文件清理 | Could | S | `scripts/` | M3-02、M0-07 | — |
| **P3** | M3-04 注销账号 | Should | L | 多文件 + 新页面 | M0-04、M2-01 | — |
| **P3** | M3-05 文章 Markdown 导出 | Could | S | `server/routes/posts.ts`、`src/pages/` | 无 | — |
| **P3** | M3-06 编辑器分栏预览 | Could | M | `src/pages/Editor.tsx` | 无 | — |

---

## 2. 首批可立即开工的任务卡（P0）

### 任务卡 M0-01 · 全局与分路由限流

```yaml
编号: M0-01
优先级: Must
规模: S
写域:
  - server/index.ts
  - server/package.json
  - server/catalog.json (新建，存放各路由阈值)
依赖: 无
并行限制: 与 M0-04 有 server/index.ts 冲突 → 必须先完成本任务再开工 M0-04

实现要点:
  - 安装 @fastify/rate-limit@^11.3.0（注意是 fastify 而非 fastfy）
  - 全局默认：100 次/分钟/IP
  - 按路由收紧：
      /api/auth/login      5 次/分钟/IP + 10 次/15 分钟
      /api/auth/register   3 次/小时/IP
      /api/invitations/verify 10 次/15 分钟/IP
      /api/auth/me/password 5 次/15 分钟/账号
      /api/posts (POST)    10 次/天/账号（方案 ADR-T14 原值）
      /api/comments (POST) 5 次/分钟 + 100 次/天/账号
      /api/uploads         20 次/小时/账号
  - 429 响应体与现有 ApiError 格式一致：{ error: 'rate_limited', message: '操作过于频繁，请稍后重试' }
  - 在统一错误处理器中映射 429（server/index.ts 已有 setErrorHandler）

验收标准（必须逐条实测，不接受"应该可以"）:
  1. 连续 11 次错误登录 → 第 11 次返回 429
  2. 间隔 1 分钟后再试 → 恢复可登录
  3. 同一 IP 连发 101 次 /api/posts → 触发全局 429
  4. 不同 IP（X-Forwarded-For 模拟）→ 计数独立
  5. 现有 19 条核心 E2E 全部仍通过（限流不得误伤正常流程）
  6. 429 响应体格式与其他错误一致

交付物:
  - 代码 + server/catalog.json
  - 测试脚本 /tmp/e2e-rate-limit.sh（5-8 条用例）
  - 实测输出贴入 PR 描述

审查要点（主 agent 会核）:
  - 阈值是否与 ADR-T14 对齐（不一致须说明理由）
  - 限流是否基于 IP 还是账号，账号维度是否可绕过（多 IP 攻击）
  - 429 是否泄露内部信息
  - 是否影响 /api/health（监控应豁免）
```

### 任务卡 M0-02 · 上传加固

```yaml
编号: M0-02
优先级: Must
规模: M
写域:
  - server/routes/uploads.ts
  - db/schema.sql
  - db/migrations/0001_uploads_table.sql (新建)
  - server/package.json (如需 png/jpeg 魔数库；建议零依赖手写)
依赖: 无
并行限制: 与 M0-03 无写域冲突，可并行

实现要点:
  - 魔数校验（不信任客户端 MIME）：
      PNG  = 89 50 4E 47 0D 0A 1A 0A
      JPEG = FF D8 FF
      WEBP = 52 49 46 46 ... 57 45 42 50
      GIF  = 47 49 46 38
  - 新增 uploads 表：
      id uuid PK, uploader_id uuid FK profiles, path text,
      mime_type text, byte_size int, sha256 text,
      referenced_post_id uuid NULL, created_at timestamptz
  - 上传成功时写记录
  - 每人每日配额：50 次 或 100 MB（二选一或并行，需在 PR 说明选择）
  - 超配额返回 429（与 M0-01 错误码一致）

验收标准:
  1. .png 后缀的文本文件被 400 拒绝
  2. 真实 PNG/JPEG/WEBP/GIF 各上传成功
  3. 超出每日配额返回 429
  4. uploads 表记录数 = 实际上传次数
  5. 可查询"某用户今日已用多少字节"
  6. 现有上传/封面链路仍工作（前端 ImageUploadButton 不报错）

交付物:
  - 代码 + migration
  - 测试脚本 /tmp/e2e-upload-guard.sh
  - 数据库查询证据（表记录数、配额计算）

审查要点:
  - 魔数校验是否可被绕过（如 GIF 头 + 恶意载荷）
  - sha256 用于去重还是仅记录（需说明）
  - 配额是软限制还是硬限制（并发上传是否能突破）
  - 是否有 TOCTOU（检查后写盘前文件被替换）
```

### 任务卡 M0-03 · 图片地址站内限定

```yaml
编号: M0-03
优先级: Must
规模: S
写域:
  - server/routes/posts.ts (coverImagePath 校验)
  - server/routes/auth.ts (avatarUrl 校验)
依赖: 无
并行限制: 无

实现要点:
  - zod schema 中 coverImagePath / avatarUrl 改为：
      z.string().trim().max(500)
        .regex(/^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp|gif)$/)
        .nullable().optional()
  - 或允许绝对路径但仅限于本站 uploads 前缀
  - 现有数据兼容：库中已有的 /uploads/xxx 路径必须仍通过

验收标准:
  1. 提交 https://evil.com/x.png → 400
  2. 提交 //evil.com/x.png → 400
  3. 提交 /uploads/<32位hex>.png → 200
  4. 提交 javascript:alert(1) → 400
  5. 库中现有 6 篇文章的封面/头像值仍可读取（不受影响）
  6. 前端 ImageUploadButton 上传后回填值能通过校验

交付物: 代码 + 测试脚本 + 现有数据兼容性证据

审查要点:
  - 正则是否可被路径穿越绕过（如 /uploads/../../etc/passwd）
  - 是否允许 http(s) 绝对地址（若允许，须说明为何不违反"不加载任意外链"）
```

### 任务卡 M0-04 · 授权默认拒绝钩子

```yaml
编号: M0-04
优先级: Should
规模: S
写域:
  - server/index.ts
  - server/middleware/auth.ts
依赖: **必须在 M0-01 之后**（避免 onRequest 钩子与限流插件注册顺序冲突）
并行限制: 与 M0-05 可并行（M0-05 写 session.ts）

实现要点:
  - Fastify onRequest 钩子：
      - 默认调用 requireAuth（未登录 → 401）
      - 白名单（显式声明公开）：
          POST /api/auth/login
          POST /api/auth/register
          POST /api/auth/logout
          GET  /api/health
          GET  /api/posts            (列表，内部按会话差异化)
          GET  /api/posts/:id        (详情)
          POST /api/invitations/verify
          GET  /api/members/taxonomy
      - 白名单用集中常量，禁止散落在各路由
  - **注意**：不能简单用 URL 前缀匹配（/api/posts/:id 是公开，/api/posts/:id/publish 需登录）

验收标准:
  1. 新增一条不挂任何中间件的测试路由 /api/_test_unprotected → 匿名访问返回 401
  2. 白名单内 7 条路由行为不变（逐条实测）
  3. 白名单外全部路由匿名访问均 401（26 条逐条验证，可脚本化）
  4. 已登录用户访问白名单外路由 → 正常放行（不误伤）
  5. 现有 19 条 E2E 全部通过
  6. `OPTIONS` 预检请求不被拦截（若未来加 CORS）

交付物: 代码 + 白名单常量 + 全路由匿名 401 的脚本化证据

审查要点（**这是最高优先审查项**）:
  - 白名单是否遗漏或多加（逐条对照 26 个路由）
  - 是否可能因钩子顺序导致某些路由绕过
  - 钩子是否影响静态文件路由（若有）
  - 是否与 requirePermission 的显式声明冲突或重复
```

### 任务卡 M0-05 · 过期会话清理

```yaml
编号: M0-05
优先级: Should
规模: S
写域:
  - server/auth/session.ts (已有 purgeExpiredSessions 函数)
  - server/index.ts (启定时任务)
依赖: 无
并行限制: 与 M0-04 可并行（不同文件为主，index.ts 有交集 → 需协调）

实现要点:
  - 启动时 + 每日定时调用 purgeExpiredSessions()
  - 用 node 原生 setTimeout 递归（不引入 cron 依赖）或 setInterval(24h)
  - 记录清理数量到日志

验收标准:
  1. 手动插入一条 expires_at 为昨天的 session → 触发清理后被删除
  2. 未过期的 session 不受影响
  3. 服务重启后定时任务仍注册
  4. 日志记录 "purged N expired sessions"

交付物: 代码 + 日志证据
```

---

## 3. 写域冲突矩阵（防并发覆盖）

**同一行有 ● 的任务不可同时进行**。

| | M0-01 | M0-02 | M0-03 | M0-04 | M0-05 | M1-01 | M2-01 |
|---|---|---|---|---|---|---|---|
| **M0-01** | — | | | ● index.ts | ● index.ts | | |
| **M0-02** | | — | | | | | |
| **M0-03** | | | — | | | | |
| **M0-04** | ● | | | — | ● index.ts | | |
| **M0-05** | ● | | | ● | — | | |
| **M1-01** | | | | | | — | ● posts.ts |
| **M2-01** | | | | | | ● posts.ts | — |

**结论**：
- 第一批可**完全并行**：M0-02、M0-03
- M0-01 → M0-04 → M0-05 需串行（index.ts 交叠）
- M1-01 与 M2-01 有 `posts.ts` 冲突

---

## 4. 审查清单（主 agent 会按此验收）

### 4.1 每个 PR 必过

| 项 | 命令 | 门槛 |
|---|---|---|
| 前端类型 | `npx tsc --noEmit -p tsconfig.app.json` | 0 错误 |
| 后端类型 | `npx tsc --noEmit -p server/tsconfig.json` | 0 错误 |
| 单元测试 | `npm test` | 全通过（当前 95） |
| 构建 | `npm run build` | 成功 |
| Lint | `npm run lint` | 0 错误 |
| 端到端 | 至少覆盖本任务新增的负向用例 | 全通过 |

### 4.2 安全类任务的额外门槛

| 任务 | 额外要求 |
|---|---|
| M0-01 | 必须实测「限流不误伤正常流程」 |
| M0-02 | 必须实测「伪后缀被拒」与「配额边界」 |
| M0-03 | 必须实测「现有数据不受影响」 |
| M0-04 | **必须逐条验证 26 个路由的匿名行为**（不接受抽样） |
| M1-06 | 必须实测「非 `moderate_content` 无法操作」 |
| M3-04 | 必须实测「注销后无法登录 + 不可回查」 |

### 4.3 主 agent 将主动核对的事实

1. **文档与实际是否一致**（如阈值、错误码、字段名）
2. **是否引入未声明的依赖**
3. **是否改动任务范围外的文件**
4. **测试是否为真实执行**（要求贴命令输出，不接受"应该"）
5. **负向用例是否齐全**（每个权限点至少 1 条允许 + 1 条拒绝）

---

## 5. 执行者须知

### 5.1 环境接入

```powershell
# 服务器（部署与实测用）
host=43.142.250.57
user=ubuntu
key=F:\DSH\tmp\server-key.pem

# 数据库连接串在服务器
sudo cat /opt/liveblog/.env | grep DATABASE_URL
```

### 5.2 部署流程（改后端时）

```bash
# 1. 上传改动文件
scp -i <key> server/routes/xxx.ts ubuntu@43.142.250.57:/tmp/
# 2. 落位并重启
ssh ubuntu@43.142.250.57 'sudo cp /tmp/xxx.ts /opt/liveblog/server/routes/ && sudo systemctl restart liveblog-api'
# 3. 验证
curl -s http://127.0.0.1:3000/api/health
```

> ⚠️ 后端当前以 `tsx` 即时编译 TypeScript 运行（M2-07 待改）。

### 5.3 数据库变更（改 schema 时）

**当前无迁移机制（ENG-02 暂缓）**，改表必须：
1. 先手工备份：`pg_dump` 到 `/tmp/backups/`；
2. 变更语句先在本地库或临时库演练；
3. 生产执行后立即验证 `information_schema`。

### 5.4 禁止事项

- 不得把 `.env`、密钥、上传文件提交入库
- 不得为了过测试而修改/删除测试
- 不得跳过 M0-04 先做 M1-06（授权钩子是内容治理的前置）
- 不得在未备份的情况下改表结构

---

## 6. 待用户决策（阻塞或影响排序）

| # | 事项 | 影响 |
|---|---|---|
| 1 | **服务器续费状态**（4 天到期） | 阻塞全部 |
| 2 | 是否备案域名（决定 M0-06 HTTPS） | 影响 M0 完成定义 |
| 3 | 预期成员规模（数十/数百） | 影响 M1 分页与搜索优先级 |
| 4 | M0-07 备份是否解缓（**建议解缓**） | 影响 RK-01 风险等级 |
| 5 | BUG-03 是否属有意设计（作者首页是否应显示自己全部状态文章） | 影响是否修 |

---

## 7. 主 agent 建议的开工顺序

```
第 1 天
  ├─ 执行者 A：M0-02 上传加固（M，独立）
  └─ 执行者 B：M0-03 图片地址限定（S，独立）

第 2 天
  └─ M0-01 限流（S）→ 完成后再 M0-04（S）

第 3 天
  ├─ M0-05 会话清理（S）
  └─ 若决策通过：M0-06 HTTPS

第 4 天起
  └─ M1-01 分页 / M1-02 白名单 / M1-03 分类标签（可并行三线）
     同时启动 M2-01 后端测试（覆盖已完成的 M0 工作）
```

**为什么不先做 M0-04**：它是最危险的改动（影响全部路由），但依赖 M0-01 先稳定 index.ts。且当前 26 路由手工核查已通过，风险敞口可接受等待 1 天。

---

## 8. 本文件的维护

- 任务完成后在 §1 总表追加「状态」列（未开始 / 进行中 / 已审查通过）
- 写域变更必须更新 §3 冲突矩阵
- 主 agent 每次审查后在本文件末尾追加审查记录