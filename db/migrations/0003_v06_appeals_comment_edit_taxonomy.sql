-- =============================================================================
-- V0.6 migration 0003：申诉表 + 评论编辑字段 + 分类标签停用排序
-- =============================================================================
-- 依据：docs/产品功能规格-V1.md §7.2/§7.3
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. 申诉表（S-03）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  -- 必须是文章作者（应用层校验；同时用唯一约束防止重复申诉）
  appellant_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) >= 4 AND length(reason) <= 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  resolved_by uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  resolution_note text CHECK (resolved_at IS NULL OR resolution_note IS NOT NULL),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- 同一篇文章同时只有一条待处理申诉（部分唯一索引）
CREATE UNIQUE INDEX IF NOT EXISTS appeals_one_pending_idx
  ON appeals (post_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS appeals_pending_idx ON appeals (created_at DESC) WHERE status = 'pending';

-- -----------------------------------------------------------------------------
-- 2. 评论可编辑（S-02）：edited_at 为空表示从未编辑
-- -----------------------------------------------------------------------------
ALTER TABLE comments ADD COLUMN IF NOT EXISTS edited_at timestamptz;

-- -----------------------------------------------------------------------------
-- 3. 分类与标签：停用 + 排序（§7.2）
-- -----------------------------------------------------------------------------
ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;
ALTER TABLE tags ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE tags ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- -----------------------------------------------------------------------------
-- 4. 评论编辑触发器：只允许作者在发表后 15 分钟内编辑，且记录 edited_at
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION enforce_comment_edit_window() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- 非内容变更跳过（由其他触发器维护 updated_at）
  IF NEW.content = OLD.content THEN
    RETURN NEW;
  END IF;
  -- 只有作者可改（应用层也会校验，这里是数据库兜底）
  IF NEW.author_id <> OLD.author_id THEN
    RAISE EXCEPTION 'Comment author is immutable';
  END IF;
  IF NEW.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Deleted comments cannot be edited';
  END IF;
  IF NEW.created_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'Comments can only be edited within 15 minutes';
  END IF;
  NEW.edited_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS comments_enforce_edit_window ON comments;
CREATE TRIGGER comments_enforce_edit_window
  BEFORE UPDATE ON comments FOR EACH ROW
  EXECUTE FUNCTION enforce_comment_edit_window();

COMMIT;