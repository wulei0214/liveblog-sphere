# LiveBlog Sphere

一个**邀请制的内容社区**：成员通过邀请码加入，发布文章、阅读交流、评论与收藏。

- **当前状态：已自托管上线**（腾讯云 · 上海，Ubuntu 22.04）。使用自有 PostgreSQL 与 Node 后端，不依赖任何第三方 BaaS。
- 演示地址：`http://43.142.250.57/`（大陆服务器，无域名/无 HTTPS）

---

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | React 18 + Vite + Tailwind + shadcn/ui | Apple 官网式视觉基准 |
| 后端 | Node 22 + Fastify 5 | `server/` 目录 |
| 数据库 | PostgreSQL 16 | 本机，仅监听 127.0.0.1 |
| 认证 | 自建（scrypt + httpOnly cookie session） | 不用 Supabase |
| 部署 | nginx :80/:8080 + systemd | SPA 静态托管 + `/api` 反代 |

## 目录结构

```
server/          后端（Fastify 路由、中间件、认证）
db/schema.sql    数据库 schema（唯一真源）
src/             前端（网页应用）
  lib/api.ts     前端 API 客户端（与后端契约对齐）
  pages/         页面
  components/    组件
docs/            需求、架构、决策、POC 记录
supabase/        历史设计参考稿（已弃用，仅存档）
```

## 本地开发

```bash
# 1. 安装依赖
npm ci

# 2. 配置环境（复制 .env.example 后填写 DATABASE_URL / SESSION_SECRET）
cp .env.example .env

# 3. 初始化数据库（需要本机 PostgreSQL 16）
npm run db:schema

# 4. 启动后端（:3000）
npm run server:dev

# 5. 启动前端（:8080，另开终端）
npm run dev
```

## 验证

```bash
npm run typecheck   # tsc --noEmit（前端）
npx tsc --noEmit -p server/tsconfig.json   # 后端类型检查
npm test            # 单元与契约测试
npm run build       # 生产构建
npm run lint        # ESLint
```

## 生产部署（腾讯云 Ubuntu 22.04）

```bash
# 后端
sudo systemctl enable --now liveblog-api

# 前端（构建后上传 dist）
npm run build
rsync -av dist/ ubuntu@<host>:/opt/liveblog/web/
```

关键路径：
- 后端：`/opt/liveblog/server`（systemd: `liveblog-api`）
- 前端：`/opt/liveblog/web`（nginx root）
- 上传：`/opt/liveblog/uploads`
- 配置：`/opt/liveblog/.env`（600）

## 产品规则

- **邀请制**：仅通过邀请码加入，每个邀请码单次使用、7 天有效。
- **默认获得发布权**：受邀成员完成注册后自动获得 `publish_posts`。
- **成员可见**：已发布文章默认仅 active 成员可见；`public_posts_enabled` 当前为 `false`。
- **三项独立权限**：`publish_posts` / `manage_members` / `moderate_content`，互不继承。
- **私人收藏**：仅本人可读，管理员无越权。
- **软删除 30 天**：文章与评论删除后 30 天内可恢复。
- **评论最多一级回复**：数据库触发器强制。

## 权限矩阵

| 操作 | 未登录 | 普通成员 | 有发布权 | 管理员 |
|---|---:|---:|---:|---:|
| 读成员可见文章 | 否 | 是 | 是 | 是 |
| 评论 / 收藏 | 否 | 是 | 是 | 是 |
| 创建 / 编辑 / 发布文章 | 否 | 否 | 是 | 视权限 |
| 管理邀请与成员 | 否 | 否 | 否 | 是 |
| 查看他人私人收藏 | 否 | 否 | 否 | **否** |

## 安全说明

- 授权由**服务端中间件**执行（`server/middleware/auth.ts`），不依赖前端状态。
- 会话 token 只存 SHA-256 于数据库，cookie 为 `httpOnly`。
- 密码使用 Node 内置 `scrypt` 加盐哈希。
- 上传文件类型白名单、大小限制、文件名随机化。
- `.env`、密钥、上传文件均不入版本库。

## 已知限制

- 无域名 → 仅 IP 访问，**无 HTTPS**（大陆服务器备案限制）。
- 无邮件服务 → **忘记密码需登录后自助修改**，无邮件找回。
- 图片上限 2 MB（带宽 4 Mbps），用户名创建后不可修改。
- 无分页（列表上限 100 条），孤儿图片不自动清理。

## 文档索引

| 文档 | 用途 |
|---|---|
| [产品需求](docs/PRODUCT-REQUIREMENTS.md) | 定位、范围、权限、验收 |
| [技术架构](docs/ARCHITECTURE.md) | 分层、数据边界、安全原则 |
| [数据库设计](docs/DATABASE-DESIGN.md) | 表结构、约束、RLS 设计参考 |
| [决策基线](docs/DECISION-BASELINE-V1.1.md) | 24 条 ADR 决策总账 |
| [实施清单](docs/IMPLEMENTATION-BACKLOG.md) | 任务状态与依赖 |
| [变更记录](docs/CHANGELOG.md) | 版本与工程变更 |
| [POC 执行记录](docs/poc/POC-EXECUTION-2026-12-07.md) | Supabase POC 实测（已弃用该路线） |

## 提交规范

Conventional Commits，中文提交信息。一次提交只做一件事，不提交生成物、密钥、上传文件。