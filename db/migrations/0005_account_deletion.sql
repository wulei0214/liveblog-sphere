-- =============================================================================
-- V0.6 批次 B migration 0005：账号注销（R-07）
-- =============================================================================
-- 依据：docs/剩余功能设计文档-V0.7.md §4.1
-- 注意：0005 的评论编辑触发器更新部分由 apply-migrations 执行时按需应用
-- =============================================================================

BEGIN;

-- 1. 账号注销申请
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS deletion_scheduled_at timestamptz;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS deletion_mode text
  CHECK (deletion_mode IN ('delete_content', 'keep_anonymized'));

-- 三个字段必须同时为空或同时有值（可重复执行：先删再加）
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_deletion_consistency;
ALTER TABLE accounts ADD CONSTRAINT accounts_deletion_consistency CHECK (
  (deletion_requested_at IS NULL AND deletion_scheduled_at IS NULL AND deletion_mode IS NULL)
  OR (deletion_requested_at IS NOT NULL AND deletion_scheduled_at IS NOT NULL AND deletion_mode IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS accounts_deletion_due_idx
  ON accounts (deletion_scheduled_at) WHERE deletion_scheduled_at IS NOT NULL;

-- 2. 评论删除时允许抹除正文（更新触发器，绕过编辑窗口）
CREATE OR REPLACE FUNCTION enforce_comment_edit_window() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.content = OLD.content THEN
    RETURN NEW;
  END IF;
  IF NEW.author_id <> OLD.author_id THEN
    RAISE EXCEPTION 'Comment author is immutable';
  END IF;
  -- 软删除与抹除正文在同一条语句里完成：不受编辑窗口限制，也不算编辑
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.edited_at := OLD.edited_at;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Deleted comments cannot be edited';
  END IF;
  IF OLD.created_at < now() - interval '15 minutes' THEN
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