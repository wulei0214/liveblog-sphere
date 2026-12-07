# C1-02 执行包：PGroonga POC

- 任务：`C1-02`（见 `docs/IMPLEMENTATION-BACKLOG.md` §1）
- 状态：**执行包就绪，待 POC 项目创建**
- 目标：验证 PGroonga 在目标区域/计划层可用，中文与混合语料检索质量可接受，且搜索结果**不绕过 RLS**。

## 0. 前置检查（决定是否继续）

PGroonga 是 Supabase PostgreSQL 的**非默认扩展**，不同计划/区域可用性不同。必须按顺序验证：

| # | 检查 | 命令/方法 | 通过条件 | 执行 |
|---|---|---|---|---|
| 0.1 | 扩展在可用列表 | Dashboard → Database → Extensions 搜索 `pgroonga` | 出现在列表 | **[自动]** |
| 0.2 | 扩展可启用 | `CREATE EXTENSION IF NOT EXISTS pgroonga;` | 无权限/不可用错误 | **[自动]** |
| 0.3 | 版本记录 | `SELECT extname, extversion FROM pg_extension WHERE extname='pgroonga';` | 记录版本 | **[自动]** |

**0.1/0.2 任一失败 → C1-02 结论为「不可用」，转入选型替代方案（见 §6），不得声称已完成。**

## 1. 测试语料（合成，禁止真实文章）

语料文件建议放 `supabase/seed/pgroonga-corpus.sql`（执行时生成，或直接内联下表）。要求覆盖：

| 类别 | 样例（合成） | 验证点 |
|---|---|---|
| 纯中文短词 | `极简主义` | 精确词命中 |
| 中文分词敏感 | `数字时代的专注力` | 是否按词/按字切分 |
| 中英混合 | `React 组件设计` | 混合语料召回 |
| 英文短语 | `attention economy` | 英文顺序/停用词 |
| 全角/半角 | `ＡＩ　模型` vs `AI 模型` | 归一化 |
| 标点与空白 | `如何  开始？` | 空白/标点容错 |
| 罕见词 | `量子纠缠坍缩` | 低召回上限 |
| 同义词 | `博客` vs `日志` | 是否需同义词词典（本期可接受不命中，需记录） |
| 长文本 | 2000 字合成正文 | 索引更新与查询延迟 |

**语料至少 30 条**，每条带 `id / title / body_markdown / category`，全部为合成内容。

## 2. 索引与查询实现

### 2.1 索引 DDL（POC 专用，需单独评审后执行）

```sql
-- 假设 posts 已有 title/content_markdown（migration 0001）
CREATE EXTENSION IF NOT EXISTS pgroonga;

-- 方案 A：单列 pgroonga 索引（标题+正文分列）
CREATE INDEX IF NOT EXISTS posts_pgroonga_title_idx
  ON public.posts USING pgroonga (title) WITH (tokenizer='TokenBigram');

CREATE INDEX IF NOT EXISTS posts_pgroonga_body_idx
  ON public.posts USING pgroonga (content_markdown) WITH (tokenizer='TokenBigram');
```

> tokenizer 选择需实测对比（`TokenBigram` / `TokenMecab` 若可用 / 默认），把对比结果写进结论。

### 2.2 查询样例

```sql
-- 标题或正文命中，限定可见性
SELECT id, title
FROM public.posts
WHERE (title &@~ '极简主义' OR content_markdown &@~ '极简主义')
  AND status = 'published'
  AND deleted_at IS NULL
ORDER BY published_at DESC
LIMIT 20;
```

**关键要求**：查询必须**同时受 RLS 约束**。禁止用 `SECURITY DEFINER` 视图或 service_role 绕过 RLS 再声称「搜索隔离已验证」。

## 3. RLS 搜索隔离（核心安全项）

用 `docs/poc/poc-test-accounts.md` 的身份逐个执行，**允许与拒绝都要实测**。

| 用例 | 会话身份 | 查询 | 期望 |
|---|---|---|---|
| 3.1 | reader | 搜索「合成文章：草稿」关键词 | 0 行（草稿不可见） |
| 3.2 | owner（草稿作者） | 同上 | ≥1 行（作者可见自己草稿） |
| 3.3 | reader | 搜索软删除文章关键词 | 0 行 |
| 3.4 | 软删文章作者 | 同上 | ≥1 行 |
| 3.5 | anon | 任意搜索 | 0 行 / 权限错误 |
| 3.6 | Auth-only | 任意搜索 | 0 行 |
| 3.7 | removed 成员 | 任意搜索 | 0 行 |
| 3.8 | suspended 成员 | 搜索他人已发布文章 | 按策略判定（本期应 0 行：不可浏览成员区） |
| 3.9 | reader | 搜索 `visibility='public'` 文章（public_posts_enabled=false） | 0 行 |

**每条用例必须附实际结果行数。**

## 4. 质量评分（需两个人独立评分，取一致结论）

对 §1 语料逐条查询，按下表打分：

| 维度 | 权重 | 评分标准（0–3 分） |
|---|---|---|
| 中文分词准确性 | 3 | 3=分词合理无碎词；0=大量碎词/串词 |
| 中英混合召回 | 2 | 3=混合查询可召回；0=完全失效 |
| 排序相关性 | 2 | 3=标题命中优先于正文；0=随机 |
| 大小写/全半角归一 | 1 | 3=等价命中；0=不命中 |
| 查询延迟 | 2 | 3=P95<50ms；2=<150ms；1=<500ms；0=>500ms |
| 索引更新成本 | 1 | 3=插入/更新开销可忽略；0=明显阻塞 |

**加权总分 ≥ 2.3 / 3 视为「中文检索质量可接受」**（阈值可在评审时调整，调整需记录理由）。

## 5. 与替代方案对比（若 PGroonga 不可用或质量不足）

| 方案 | 中文效果预期 | 运维成本 | 备注 |
|---|---|---|---|
| PGroonga | 强（专为 CJK） | 中（非默认扩展） | 首选 |
| `pg_trgm` + `zhparser` | 中 | 中 | 依赖额外分词器 |
| `to_tsvector('simple')` | 弱（不分中文词） | 低 | 仅作兜底 |
| 应用层检索（服务端） | 可控 | 高 | 需自建索引与同步 |

**决策要求**：若走替代方案，必须回到 `docs/DATABASE-DESIGN.md` 与 `DECISION-LOG.md` 更新，不得直接改实现。

## 6. 证据与结论回填

**实测结果回填（2026-12-07，项目 `tcldwpnusejqeqaypzoy`）：**

| 项 | 结果 | 证据 |
|---|---|---|
| 扩展可用性（0.1–0.3） | ✅ **可用**，`pgroonga 3.2.5`，已成功启用 | `pg_available_extensions` + `pg_extension` 实查 |
| 其他可用扩展 | `pg_trgm 1.6`、`vector 0.8.2`；**无 zhparser / pg_jieba** | 同上 |
| tokenizer 选型 | `TokenBigram`（标题 + 正文各一索引）；中文分词准确（`'暂停作者'` 精确命中 1 篇） | 实测查询 |
| 索引真实生效 | ✅ `Index Scan using poc_posts_title_pgroonga` + `Index Cond: (title &@~ '合成')` | `EXPLAIN (COSTS OFF)` |
| 中文质量加权分 | **未评分**——需两人独立评分，本次仅单人功能性验证 | — |
| RLS 隔离 | ✅ **通过**：`anon` → `permission denied`；`Auth-only` → 0 行；超级用户对照 5 行 | `POC-EXECUTION-2026-12-07.md` §4 |
| 结论 | **可用**（功能性与隔离验证通过；质量评分待第二位评审人后定论） | — |

> 未完成：§4 的两人独立评分；§3 的 9 条细粒度用例中，草稿/软删/public 与「无权限会话」已覆盖，其余待补。
