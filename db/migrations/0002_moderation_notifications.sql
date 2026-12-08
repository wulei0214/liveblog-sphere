-- =============================================================================
-- V0.5 migration 0002：举报、内容治理、通知
-- =============================================================================
-- 依据：docs/产品功能规格-V1.md §3.1 C-11/C-12/C-13
-- 设计要点：
--   * 举报匿名于作者：reports 表不含被举报内容作者视角的举报人字段
--   * 举报必须选原因（CHECK 约束 + 应用层 zod）
--   * 内容隐藏用 hidden_at/hidden_reason，保留原文（治理可恢复）
--   * 通知只做两类：被回复、文章被治理；只追加不修改
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. 举报表
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 被举报对象
  target_type text NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id uuid NOT NULL,
  -- 举报原因（必须从固定列表选择）
  reason text NOT NULL CHECK (reason IN (
    'spam',            -- 垃圾广告
    'abuse',           -- 人身攻击
    'illegal',         -- 违法违规
    'privacy',         -- 泄露隐私
    'off_topic',       -- 与社区无关
    'other'            -- 其他（须补充说明）
  )),
  detail text,
  -- 举报人（举报者身份用于防重复举报与审计；对作者不可见）
  reporter_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  -- 处理状态：pending → resolved / dismissed
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
  resolved_by uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- detail 在 other 时必填
  -- detail 在 other 时必填
  CONSTRAINT reports_detail_required CHECK (
    reason <> 'other' OR (detail IS NOT NULL AND length(btrim(detail)) >= 5)
  )
);

-- 同一人对同一目标只允许一条未处理举报（部分唯一索引）
CREATE UNIQUE INDEX IF NOT EXISTS reports_no_duplicate_pending_idx
  ON reports (target_type, target_id, reporter_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS reports_pending_idx ON reports (created_at DESC) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS reports_target_idx ON reports (target_type, target_id);

-- -----------------------------------------------------------------------------
-- 2. 内容治理字段（隐藏/恢复，保留原文）
-- -----------------------------------------------------------------------------
ALTER TABLE posts ADD COLUMN IF NOT EXISTS hidden_at timestamptz;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS hidden_reason text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS hidden_by uuid REFERENCES profiles(id) ON DELETE RESTRICT;

ALTER TABLE comments ADD COLUMN IF NOT EXISTS hidden_at timestamptz;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS hidden_reason text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS hidden_by uuid REFERENCES profiles(id) ON DELETE RESTRICT;

-- 隐藏必须带原因
ALTER TABLE posts ADD CONSTRAINT posts_hidden_reason_required
  CHECK ((hidden_at IS NULL) OR (hidden_reason IS NOT NULL AND length(btrim(hidden_reason)) >= 5));
ALTER TABLE comments ADD CONSTRAINT comments_hidden_reason_required
  CHECK ((hidden_at IS NULL) OR (hidden_reason IS NOT NULL AND length(btrim(hidden_reason)) >= 5));

-- 治理事件（只追加）
CREATE TABLE IF NOT EXISTS moderation_events (
  id bigserial PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('hidden', 'restored')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS moderation_target_idx ON moderation_events (target_type, target_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. 通知表（只追加 + 已读标记）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  -- reply：有人回复了我的评论；moderation：我的内容被隐藏或恢复
  type text NOT NULL CHECK (type IN ('reply', 'moderation')),
  -- 通知正文要素
  actor_id uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES comments(id) ON DELETE CASCADE,
  -- moderation 的原因与动作
  payload jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_recipient_idx
  ON notifications (recipient_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS notifications_all_idx
  ON notifications (recipient_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. 评论最少字数：1 → 10
-- -----------------------------------------------------------------------------
ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_content_nonempty;
ALTER TABLE comments ADD CONSTRAINT comments_content_nonempty CHECK (length(btrim(content)) >= 10);

-- -----------------------------------------------------------------------------
-- 5. 通知写入辅助函数（评论被回复时自动创建通知）
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION notify_comment_reply() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  parent_author uuid;
  post_author uuid;
  new_author uuid := NEW.author_id;
BEGIN
  -- 回复场景：通知父评论作者
  IF NEW.parent_id IS NOT NULL THEN
    SELECT author_id INTO parent_author FROM public.comments WHERE id = NEW.parent_id;
    -- 不通知自己
    IF parent_author IS NOT NULL AND parent_author <> new_author THEN
      INSERT INTO public.notifications (recipient_id, type, actor_id, post_id, comment_id, payload)
      VALUES (parent_author, 'reply', new_author, NEW.post_id, NEW.id,
              jsonb_build_object('preview', left(NEW.content, 80)));
    END IF;
  ELSE
    -- 顶层评论：通知文章作者
    SELECT author_id INTO post_author FROM public.posts WHERE id = NEW.post_id;
    IF post_author IS NOT NULL AND post_author <> new_author THEN
      INSERT INTO public.notifications (recipient_id, type, actor_id, post_id, comment_id, payload)
      VALUES (post_author, 'reply', new_author, NEW.post_id, NEW.id,
              jsonb_build_object('preview', left(NEW.content, 80)));
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS comments_notify_reply ON comments;
CREATE TRIGGER comments_notify_reply
  AFTER INSERT ON comments FOR EACH ROW EXECUTE FUNCTION notify_comment_reply();

COMMIT;