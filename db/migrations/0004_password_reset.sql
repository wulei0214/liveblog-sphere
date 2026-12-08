-- =============================================================================
-- V0.6 migration 0004：忘记密码重置码（S-04）
-- =============================================================================
-- 设计：管理员生成一次性重置码（明文只显示一次），用户凭码 + 邮箱设新密码。
-- 不依赖邮件服务（符合当前无 SMTP 的现状）。
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- SHA-256(重置码)，明文只在生成时返回一次
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  -- 单次使用 + 24 小时有效
  used_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT password_resets_expiry CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS password_resets_account_idx ON password_resets (account_id, created_at DESC);

COMMIT;