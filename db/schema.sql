-- =============================================================================
-- LiveBlog Sphere — 自托管 PostgreSQL schema（大陆服务器，无 Supabase 依赖）
-- =============================================================================
-- 目标：腾讯云服务器本机 PostgreSQL 17。
-- 与 Supabase 版的差异：
--   * 无 auth.users / anon / authenticated 角色 → 用本文件 accounts + sessions 表
--   * 无 RLS POLICY → 授权改由后端应用层中间件执行（见 server/middleware/）
--   * 保留全部 CHECK 约束与业务触发器（纯 PostgreSQL 逻辑）
-- 版本化：本文件是唯一 schema 真源；变更必须新增 db/migrations/NNNN_*.sql，
--         不要直接改已上线的 schema.sql。
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- 中文/模糊搜索兜底

-- ---------------------------------------------------------------------------
-- 1. 认证：账号与会话（业务主体仍是 profiles）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  -- scrypt$N$r$p$salt_hex$hash_hex（由 server/auth/password.ts 生成）
  password_hash text NOT NULL,
  email_verified_at timestamptz,
  is_disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_email_nonempty CHECK (length(btrim(email)) > 0)
);
-- 邮箱大小写不敏感唯一
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_lower_uidx ON accounts (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  -- 只存 cookie 里 token 的 SHA-256，明文只存在于浏览器
  token_hash text PRIMARY KEY CHECK (length(token_hash) = 64),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text,
  ip inet,
  CONSTRAINT sessions_expiry_after_creation CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS sessions_account_idx ON sessions (account_id, expires_at DESC);

-- ---------------------------------------------------------------------------
-- 2. 业务主体资料
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 注销时解绑账号但保留业务主体与历史内容归属
  account_id uuid UNIQUE REFERENCES accounts(id) ON DELETE SET NULL,
  username text NOT NULL,
  display_name text,
  avatar_url text,
  bio text,
  is_anonymized boolean NOT NULL DEFAULT false,
  anonymized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_username_nonempty CHECK (length(btrim(username)) > 0),
  CONSTRAINT profiles_anonymization_pair CHECK (
    (is_anonymized AND anonymized_at IS NOT NULL)
    OR (NOT is_anonymized AND anonymized_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_uidx ON profiles (lower(username));

-- ---------------------------------------------------------------------------
-- 3. 社区设置（单例）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS community_settings (
  setting_id smallint PRIMARY KEY DEFAULT 1,
  registration_mode text NOT NULL DEFAULT 'invite_only'
    CHECK (registration_mode IN ('invite_only', 'open')),
  default_post_visibility text NOT NULL DEFAULT 'members'
    CHECK (default_post_visibility IN ('members', 'public')),
  public_posts_enabled boolean NOT NULL DEFAULT false,
  comment_requires_approval boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT community_settings_singleton CHECK (setting_id = 1)
);
INSERT INTO community_settings (setting_id) VALUES (1) ON CONFLICT (setting_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. 邀请（纯邀请码，单次使用）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- SHA-256(明文邀请码)，明文只在生成时返回一次
  code_hash text NOT NULL UNIQUE
    CHECK (length(code_hash) = 64 AND code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  claimed_by uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  claimed_at timestamptz,
  revoked_by uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  expired_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invitations_expiry_after_creation CHECK (expires_at > created_at),
  CONSTRAINT invitations_claim_pair CHECK ((claimed_by IS NULL) = (claimed_at IS NULL)),
  CONSTRAINT invitations_revoke_pair CHECK ((revoked_by IS NULL) = (revoked_at IS NULL)),
  CONSTRAINT invitations_terminal_state_exclusive CHECK (
    num_nonnulls(claimed_at, revoked_at, expired_at) <= 1
  )
);
CREATE INDEX IF NOT EXISTS invitations_creator_created_idx ON invitations (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS invitations_pending_idx ON invitations (expires_at)
  WHERE claimed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL;

-- ---------------------------------------------------------------------------
-- 5. 成员与权限
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS memberships (
  user_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'removed')),
  join_method text NOT NULL
    CHECK (join_method IN ('invitation', 'self_registration', 'admin_added')),
  invitation_id uuid UNIQUE REFERENCES invitations(id) ON DELETE RESTRICT,
  joined_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memberships_invitation_consistency CHECK (
    (join_method = 'invitation' AND invitation_id IS NOT NULL)
    OR (join_method <> 'invitation' AND invitation_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS memberships_status_joined_idx ON memberships (status, joined_at DESC);

CREATE TABLE IF NOT EXISTS member_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  permission_code text NOT NULL
    CHECK (permission_code IN ('publish_posts', 'manage_members', 'moderate_content')),
  is_active boolean NOT NULL DEFAULT true,
  grant_source text NOT NULL
    CHECK (grant_source IN ('invite_default', 'admin_grant', 'qualification', 'owner_setup', 'system')),
  granted_by uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  revoke_reason text,
  CONSTRAINT member_permissions_user_code_unique UNIQUE (user_id, permission_code),
  CONSTRAINT member_permissions_revocation_consistency CHECK (
    (is_active AND revoked_at IS NULL) OR (NOT is_active AND revoked_at IS NOT NULL)
  )
);

-- 审计表：只追加
CREATE TABLE IF NOT EXISTS invitation_events (
  id bigserial PRIMARY KEY,
  invitation_id uuid NOT NULL REFERENCES invitations(id) ON DELETE RESTRICT,
  actor_profile_id uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created', 'claimed', 'revoked', 'expired', 'code_rotated')),
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS membership_events (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  actor_profile_id uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  from_status text,
  to_status text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS member_permission_events (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  actor_profile_id uuid REFERENCES profiles(id) ON DELETE RESTRICT,
  permission_code text NOT NULL,
  action text NOT NULL CHECK (action IN ('granted', 'revoked')),
  grant_source text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 6. 内容：分类、标签、文章、修订、评论、收藏
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_name_nonempty CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tags_name_nonempty CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  title text NOT NULL,
  slug text NOT NULL,
  content_markdown text NOT NULL,
  excerpt text,
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  cover_image_path text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  visibility text NOT NULL DEFAULT 'members' CHECK (visibility IN ('members', 'public')),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT posts_title_nonempty CHECK (length(btrim(title)) > 0),
  CONSTRAINT posts_slug_nonempty CHECK (length(btrim(slug)) > 0),
  CONSTRAINT posts_content_nonempty CHECK (length(btrim(content_markdown)) > 0),
  CONSTRAINT posts_published_at_consistency CHECK (status <> 'published' OR published_at IS NOT NULL)
);
-- 未软删除文章 slug 全局唯一
CREATE UNIQUE INDEX IF NOT EXISTS posts_slug_live_uidx ON posts (slug) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_author_created_idx ON posts (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS posts_published_idx ON posts (status, visibility, published_at DESC)
  WHERE deleted_at IS NULL;
-- 中文/模糊搜索兜底（PGroonga 可选增强）
CREATE INDEX IF NOT EXISTS posts_title_trgm_idx ON posts USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS posts_body_trgm_idx ON posts USING gin (content_markdown gin_trgm_ops);

CREATE TABLE IF NOT EXISTS post_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  title text NOT NULL,
  content_markdown text NOT NULL,
  excerpt text,
  changed_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  change_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT post_revisions_no_unique UNIQUE (post_id, revision_no)
);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  parent_id uuid,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT comments_content_nonempty CHECK (length(btrim(content)) > 0),
  CONSTRAINT comments_content_max CHECK (length(content) <= 4000),
  -- 回复必须属于同一文章
  CONSTRAINT comments_parent_same_post FOREIGN KEY (parent_id, post_id)
    REFERENCES comments (id, post_id) ON DELETE CASCADE,
  CONSTRAINT comments_parent_unique UNIQUE (id, post_id),
  CONSTRAINT comments_no_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);

-- ---------------------------------------------------------------------------
-- 7. 触发器：时间戳维护 + 业务不变量
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts','profiles','community_settings','memberships','categories','posts','comments']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_set_updated_at', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      t || '_set_updated_at', t);
  END LOOP;
END $$;

-- 公开发布关闭时拒绝 public 文章（与 Supabase 版同语义）
CREATE OR REPLACE FUNCTION enforce_public_posts_setting() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.visibility = 'public' THEN
    IF NOT (SELECT public_posts_enabled FROM public.community_settings WHERE setting_id = 1) THEN
      RAISE EXCEPTION 'Public post publishing is disabled for this community';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS posts_enforce_public_posts_setting ON posts;
CREATE TRIGGER posts_enforce_public_posts_setting
  BEFORE INSERT OR UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION enforce_public_posts_setting();

-- 评论最多一级回复
CREATE OR REPLACE FUNCTION enforce_reply_depth_one() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE parent_parent uuid;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT parent_id INTO parent_parent FROM public.comments WHERE id = NEW.parent_id;
  IF parent_parent IS NOT NULL THEN
    RAISE EXCEPTION 'Replies are limited to one level';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS comments_enforce_reply_depth_one ON comments;
CREATE TRIGGER comments_enforce_reply_depth_one
  BEFORE INSERT ON comments FOR EACH ROW EXECUTE FUNCTION enforce_reply_depth_one();

-- 评论作者与所属文章不可变更
CREATE OR REPLACE FUNCTION prevent_comment_identity_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.author_id <> OLD.author_id OR NEW.post_id <> OLD.post_id THEN
    RAISE EXCEPTION 'Comment author and post are immutable';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS comments_prevent_identity_change ON comments;
CREATE TRIGGER comments_prevent_identity_change
  BEFORE UPDATE ON comments FOR EACH ROW EXECUTE FUNCTION prevent_comment_identity_change();

-- 文章作者不可变更
CREATE OR REPLACE FUNCTION prevent_post_author_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.author_id <> OLD.author_id THEN
    RAISE EXCEPTION 'Post author is immutable';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS posts_prevent_author_change ON posts;
CREATE TRIGGER posts_prevent_author_change
  BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION prevent_post_author_change();

COMMIT;
