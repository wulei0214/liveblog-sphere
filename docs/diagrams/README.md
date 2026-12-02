# LiveBlog Sphere 架构图

本目录存放基于 **PR #5 / 决策基线 V1.1**（提交 `92f928275b3e37cc50e7ebaaf3b2dff7aaca7d78`）绘制的架构图。

> **重要：这些图描述的是目标设计，不是已实现状态。**
> 图中所有安全边界（RLS、GRANT、可信写入网关、私有存储）均**尚未在真实数据库验证**。
> V1.1 明确要求：C1 POC 与 C2 法律复核通过前，不得承载真实个人数据，也不得宣称安全性已实测通过。

## 图表清单

| 图 | 文件 | 回答什么问题 |
|---|---|---|
| 系统架构 | [architecture.html](architecture.html) | 系统由哪些部分组成，信任边界在哪，三层身份如何分离 |
| 流程图 | [workflow.html](workflow.html) | 邀请制入会的完整流程，两条身份路径如何汇入同一准入事务 |
| 时序图 | [sequence.html](sequence.html) | 邀请领取事务的逐步交互，含并发保护与 HMAC 比对 |
| 数据流图 | [dataflow.html](dataflow.html) | 内容写入与读取各经过哪些闸门，授权边界在哪一层 |
| 生命周期图 | [lifecycle.html](lifecycle.html) | 成员从匿名到 active 的状态迁移，含暂停、移除、注销、回归 |

每个 `.html` 均完全自包含（单文件、无外部资源依赖，仅页脚含 GitHub 链接），可直接双击离线打开。
配套的 `.json` 是可复现的图表源文件。

## 图中体现的核心设计约束

以下规则来自 [DECISION-BASELINE-V1.1.md](../DECISION-BASELINE-V1.1.md)，是图中所有边界的依据：

1. **文章默认仅 active members 可见**，公开发布关闭；草稿仅作者可见。
2. **Auth 身份 ≠ 社区成员**。Auth 记录只证明邮箱控制权；成员资格必须经邀请领取事务产生。
3. **`profiles.id` 是稳定业务主体**，`auth_user_id` 可空可替换（`ON DELETE SET NULL`）。
4. **RLS + GRANT 是唯一边界**；前端状态、localStorage、`user_metadata` 均不构成授权。
5. **跨表写操作必须经受信任网关 + 单一数据库事务**（ADR-T12），不得由浏览器分段写入。
6. **`current_profile_id()` 是唯一 `SECURITY DEFINER` 例外**，其余须单独批准。
7. **媒体走私有 bucket + 短时签名 URL**（≤120 秒），只存对象路径，不用永久公开 URL。
8. **localStorage adapter 只验证领域行为与契约**，不证明安全属性（单次消费、并发、越权拒绝）。

## 重新生成

图表由 Archify 生成，源文件在本目录。如需修改后重新校验：

```bash
node <archify-skill>/bin/archify.mjs finalize <type> \
  docs/diagrams/<name>.json docs/diagrams/<name>.html \
  --quality showcase --json
```

`<type>` 取值为 `architecture` / `workflow` / `sequence` / `dataflow` / `lifecycle`。
注意：`.archify/` 工作目录与生成中间回执已在 `.gitignore` 中排除，不入库。

## 校验状态

五张图均通过 Archify 的四项自动化门禁（`validate` / `deliver` / `check` / `browser-check`，后者为真实浏览器渲染验证）。

**未经人工目视审查。** `dataflow` 与 `lifecycle` 的自动检查报告了若干路线交叉（dataflow 3 处、lifecycle 2 处），属布局器自动布线的视觉交叉，不影响语义正确性，未为消除交叉而删减任何关系。

## 与代码的关系

图中组件标注了源码证据（`sources`），指向仓库中的具体位置：

- `docs/DECISION-BASELINE-V1.1.md`：决策依据
- `docs/sql/identity-content-schema-reference.sql`：15 张表、23 条 RLS 策略（设计参考，非 migration）
- `src/App.tsx`：当前前端路由现状（不可信边界的一端）

**当前代码与目标架构存在显著差距**：业务数据仍在浏览器 localStorage，无正式 migration，无 RLS 实测。差距清单见 [IMPLEMENTATION-BACKLOG.md](../IMPLEMENTATION-BACKLOG.md)。
