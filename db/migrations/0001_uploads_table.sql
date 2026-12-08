-- =============================================================================
-- M0-02：上传记录表（变更 0001）
-- =============================================================================
-- 依据：SEC-03 上传文件不入库、无引用关系、无配额
-- 幂等：CREATE TABLE IF NOT EXISTS，可重复执行
-- =============================================================================

CREATE TABLE IF NOT EXISTS uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  -- 相对路径，与返回给前端的 /uploads/<hex>.<ext> 一致
  path text NOT NULL UNIQUE,
  -- 按文件头实际判定的类型，不信客户端声明
  mime_type text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size > 0),
  sha256 text NOT NULL CHECK (length(sha256) = 64),
  -- 引用关系（可空：上传后可能未被任何文章引用）
  referenced_post_id uuid REFERENCES posts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 配额查询：某用户某时间窗内的上传量与字节数
CREATE INDEX IF NOT EXISTS uploads_uploader_created_idx
  ON uploads (uploader_id, created_at DESC);

-- 孤儿清理查询：未被引用的上传
CREATE INDEX IF NOT EXISTS uploads_unreferenced_idx
  ON uploads (created_at)
  WHERE referenced_post_id IS NULL;