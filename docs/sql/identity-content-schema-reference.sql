-- LiveBlog Sphere - PostgreSQL / Supabase reference schema
-- Version: 1.2.0 | Date: 2026-12-02
-- STATUS: DESIGN REFERENCE ONLY. NOT A MIGRATION. NOT EXECUTED OR DATABASE-TESTED.
-- Supabase is the selected platform direction; dedicated POC and Production projects remain separate.
-- Do not execute until C1/C2 gates, target Production project/region and migration review are approved.
-- This reference is not a complete implementation of V1.1: moderation, media metadata, retention workers,
-- notification/outbox, PGroonga and backup operations require separately reviewed migrations.
--
-- Product decisions represented here:
--   * invite-only in phase 1; invitations are single-use
--   * invited active members receive publish_posts by default
--   * future self-registration members do NOT receive publish_posts by default
--   * published posts default to members visibility; public publishing is disabled
--   * favorites are private; likes/follows/messages/achievement tables are out of scope
--   * moderate_content is independent from manage_members and publish_posts
--   * categories are single-level; PGroonga is the preferred Chinese search extension (POC required)
--   * private media objects require post_media metadata and Storage policies in follow-up migrations
--
-- Prerequisites: Supabase Auth schema with auth.users and standard roles anon/authenticated.
-- No project ref, key, extension, live data, or production object is referenced here.

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Community settings (single row)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_settings (
  setting_id smallint PRIMARY KEY DEFAULT 1 CHECK (setting_id = 1),
  registration_mode text NOT NULL DEFAULT 'invite_only'
    CHECK (registration_mode IN ('invite_only', 'open')),
  default_post_visibility text NOT NULL DEFAULT 'members'
    CHECK (default_post_visibility IN ('members', 'public')),
  public_posts_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.community_settings (setting_id, registration_mode, default_post_visibility, public_posts_enabled)
VALUES (1, 'invite_only', 'members', false)
ON CONFLICT (setting_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Identity profile, invitations, memberships and permissions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  username text NOT NULL,
  display_name text,
  avatar_url text,
  bio text,
  is_anonymized boolean NOT NULL DEFAULT false,
  -- Internal projection maintained atomically with membership status by trusted transactions.
  directory_visible boolean NOT NULL DEFAULT false,
  anonymized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_username_nonempty CHECK (length(btrim(username)) > 0),
  CONSTRAINT profiles_anonymization_pair CHECK (
    (is_anonymized AND anonymized_at IS NOT NULL)
    OR (NOT is_anonymized AND anonymized_at IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_uidx
  ON public.profiles (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS profiles_auth_user_id_uidx
  ON public.profiles (auth_user_id) WHERE auth_user_id IS NOT NULL;

-- Sole SECURITY DEFINER identity bridge for RLS. No caller-supplied ID is accepted.
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $current_profile$
  SELECT p.id
  FROM public.profiles AS p
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND p.auth_user_id = (SELECT auth.uid())
  LIMIT 1
$current_profile$;
-- On Supabase this function must be owned by postgres so the lookup bypasses profile RLS
-- without recursively invoking the same policy. Review this owner requirement per provider.
ALTER FUNCTION public.current_profile_id() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO authenticated;

CREATE TABLE IF NOT EXISTS public.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  -- 'unbound' is reserved for a possible future flow only; phase 1 has no claim path for it.
  -- The phase-1 trusted claim service must accept verified_primary_contact exclusively.
  binding_mode text NOT NULL DEFAULT 'verified_primary_contact'
    CHECK (binding_mode IN ('verified_primary_contact', 'unbound')),
  bound_contact_type text CHECK (bound_contact_type IN ('email', 'phone')),
  -- HMAC-SHA-256(normalized verified contact, server-side pepper); no raw contact.
  bound_contact_hash text,
  expires_at timestamptz NOT NULL,
  claimed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  claimed_at timestamptz,
  revoked_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  expired_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invitations_token_hash_sha256 CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT invitations_expiry_after_creation CHECK (expires_at > created_at),
  CONSTRAINT invitations_claim_pair CHECK ((claimed_by IS NULL) = (claimed_at IS NULL)),
  CONSTRAINT invitations_revoke_pair CHECK ((revoked_by IS NULL) = (revoked_at IS NULL)),
  CONSTRAINT invitations_terminal_state_exclusive CHECK (num_nonnulls(claimed_at, revoked_at, expired_at) <= 1),
  CONSTRAINT invitations_contact_binding CHECK (
    (binding_mode = 'verified_primary_contact' AND (
      (claimed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL
       AND bound_contact_type = 'email' AND bound_contact_hash IS NOT NULL
       AND bound_contact_hash ~ '^[0-9a-f]{64}
);
CREATE INDEX IF NOT EXISTS invitations_creator_created_idx
  ON public.invitations (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS invitations_pending_expiry_idx
  ON public.invitations (expires_at)
  WHERE claimed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL;

-- Append-only invitation audit. Both actor and subject point to stable tombstone profiles.
CREATE TABLE IF NOT EXISTS public.invitation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id uuid NOT NULL REFERENCES public.invitations(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('created', 'claimed', 'revoked', 'expired')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  subject_user_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invitation_events_invitation_created_idx
  ON public.invitation_events (invitation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.community_memberships (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'removed')),
  join_method text NOT NULL
    CHECK (join_method IN ('invitation', 'self_registration', 'admin_added')),
  invitation_id uuid UNIQUE REFERENCES public.invitations(id) ON DELETE RESTRICT,
  joined_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memberships_invitation_consistency CHECK (
    (join_method = 'invitation' AND invitation_id IS NOT NULL)
    OR (join_method <> 'invitation' AND invitation_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS memberships_status_joined_idx
  ON public.community_memberships (status, joined_at DESC);

-- Audit subjects and actors reference stable profiles; tombstone profiles are retained.
CREATE TABLE IF NOT EXISTS public.membership_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('joined', 'suspended', 'reactivated', 'removed')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('invitation', 'admin_action', 'self_registration', 'system')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS membership_events_user_created_idx
  ON public.membership_events (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.member_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  permission_code text NOT NULL CHECK (permission_code IN ('publish_posts', 'manage_members', 'moderate_content')),
  is_active boolean NOT NULL DEFAULT true,
  grant_source text NOT NULL CHECK (grant_source IN ('invite_default', 'admin_grant', 'qualification', 'owner_setup', 'system')),
  granted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  revoke_reason text,
  CONSTRAINT member_permissions_user_code_unique UNIQUE (user_id, permission_code),
  CONSTRAINT member_permissions_revocation_consistency CHECK (
    (is_active AND revoked_at IS NULL)
    OR (NOT is_active AND revoked_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS member_permissions_active_lookup_idx
  ON public.member_permissions (user_id, permission_code)
  WHERE is_active;

CREATE TABLE IF NOT EXISTS public.member_permission_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  permission_code text NOT NULL CHECK (permission_code IN ('publish_posts', 'manage_members')),
  action text NOT NULL CHECK (action IN ('granted', 'revoked')),
  grant_source text NOT NULL CHECK (grant_source IN ('invite_default', 'admin_grant', 'qualification', 'owner_setup', 'system')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS member_permission_events_user_created_idx
  ON public.member_permission_events (user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Content tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_name_nonempty CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tags_name_nonempty CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title text NOT NULL,
  slug text NOT NULL,
  content_markdown text NOT NULL,
  excerpt text,
  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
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
CREATE UNIQUE INDEX IF NOT EXISTS posts_slug_live_uidx
  ON public.posts (lower(slug)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_author_status_updated_idx
  ON public.posts (author_id, status, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_member_feed_idx
  ON public.posts (published_at DESC, id DESC)
  WHERE status = 'published' AND visibility = 'members' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_category_published_idx
  ON public.posts (category_id, published_at DESC)
  WHERE status = 'published' AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.post_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  title text NOT NULL,
  content_markdown text NOT NULL,
  excerpt text,
  changed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  change_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT post_revisions_post_revision_unique UNIQUE (post_id, revision_no)
);
CREATE INDEX IF NOT EXISTS post_revisions_post_created_idx
  ON public.post_revisions (post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.post_tags (
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES public.tags(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, tag_id)
);
CREATE INDEX IF NOT EXISTS post_tags_tag_post_idx ON public.post_tags (tag_id, post_id);

CREATE TABLE IF NOT EXISTS public.comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  parent_id uuid,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT comments_content_nonempty CHECK (length(btrim(content)) > 0),
  CONSTRAINT comments_id_post_unique UNIQUE (id, post_id),
  CONSTRAINT comments_parent_same_post_fk
    FOREIGN KEY (parent_id, post_id)
    REFERENCES public.comments (id, post_id)
    ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS comments_post_created_idx
  ON public.comments (post_id, created_at ASC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS comments_author_created_idx
  ON public.comments (author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.favorites (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS favorites_user_created_idx
  ON public.favorites (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS favorites_post_idx ON public.favorites (post_id);

-- -----------------------------------------------------------------------------
-- 4. Small SECURITY INVOKER trigger functions (no SECURITY DEFINER functions)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS community_settings_set_updated_at ON public.community_settings;
CREATE TRIGGER community_settings_set_updated_at BEFORE UPDATE ON public.community_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS community_memberships_set_updated_at ON public.community_memberships;
CREATE TRIGGER community_memberships_set_updated_at BEFORE UPDATE ON public.community_memberships
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS categories_set_updated_at ON public.categories;
CREATE TRIGGER categories_set_updated_at BEFORE UPDATE ON public.categories
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS posts_set_updated_at ON public.posts;
CREATE TRIGGER posts_set_updated_at BEFORE UPDATE ON public.posts
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS comments_set_updated_at ON public.comments;
CREATE TRIGGER comments_set_updated_at BEFORE UPDATE ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_public_posts_setting()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_public_enabled boolean;
BEGIN
  SELECT s.public_posts_enabled
    INTO v_public_enabled
    FROM public.community_settings AS s
   WHERE s.setting_id = 1;

  IF NEW.visibility = 'public' AND COALESCE(v_public_enabled, false) = false THEN
    RAISE EXCEPTION 'Public post publishing is disabled for this community'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS posts_enforce_public_posts_setting ON public.posts;
CREATE TRIGGER posts_enforce_public_posts_setting
BEFORE INSERT OR UPDATE OF visibility ON public.posts
FOR EACH ROW EXECUTE FUNCTION public.enforce_public_posts_setting();

CREATE OR REPLACE FUNCTION public.enforce_comment_reply_depth_one()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_parent_parent_id uuid;
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    SELECT c.parent_id
      INTO v_parent_parent_id
      FROM public.comments AS c
     WHERE c.id = NEW.parent_id
       AND c.post_id = NEW.post_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent comment must belong to the same post'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF v_parent_parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'Only one reply level is supported'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS comments_enforce_reply_depth_one ON public.comments;
CREATE TRIGGER comments_enforce_reply_depth_one
BEFORE INSERT OR UPDATE OF parent_id, post_id ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.enforce_comment_reply_depth_one();

CREATE OR REPLACE FUNCTION public.prevent_comment_identity_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.post_id IS DISTINCT FROM OLD.post_id
     OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
    RAISE EXCEPTION 'Comment post_id and author_id are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS comments_prevent_identity_change ON public.comments;
CREATE TRIGGER comments_prevent_identity_change
BEFORE UPDATE ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.prevent_comment_identity_change();

-- Functions are intended only for trigger execution; do not expose as callable API methods.
-- V1.1 retention of 20 revisions, 30-day purge scheduling, moderation events/appeals,
-- post_media metadata, Storage policies and PGroonga indexes require separate reviewed
-- migrations and automated tests; they are not implemented by this reference SQL.
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_public_posts_setting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_comment_reply_depth_one() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_comment_identity_change() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. RLS on every public table
-- -----------------------------------------------------------------------------
ALTER TABLE public.community_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_permission_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;

-- Clear only the named policies so this reference script can be reviewed/reapplied in an isolated DB.
DROP POLICY IF EXISTS community_settings_member_read ON public.community_settings;
DROP POLICY IF EXISTS profiles_member_read ON public.profiles;
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
DROP POLICY IF EXISTS memberships_self_read ON public.community_memberships;
DROP POLICY IF EXISTS membership_events_self_read ON public.membership_events;
DROP POLICY IF EXISTS member_permissions_self_read ON public.member_permissions;
DROP POLICY IF EXISTS member_permission_events_self_read ON public.member_permission_events;
DROP POLICY IF EXISTS categories_member_read ON public.categories;
DROP POLICY IF EXISTS tags_member_read ON public.tags;
DROP POLICY IF EXISTS posts_member_read ON public.posts;
DROP POLICY IF EXISTS posts_author_insert ON public.posts;
DROP POLICY IF EXISTS posts_author_update ON public.posts;
DROP POLICY IF EXISTS post_revisions_visible_read ON public.post_revisions;
DROP POLICY IF EXISTS post_revisions_author_insert ON public.post_revisions;
DROP POLICY IF EXISTS post_tags_visible_read ON public.post_tags;
DROP POLICY IF EXISTS post_tags_author_insert ON public.post_tags;
DROP POLICY IF EXISTS post_tags_author_delete ON public.post_tags;
DROP POLICY IF EXISTS comments_visible_read ON public.comments;
DROP POLICY IF EXISTS comments_member_insert ON public.comments;
DROP POLICY IF EXISTS comments_author_update ON public.comments;
DROP POLICY IF EXISTS favorites_self_read ON public.favorites;
DROP POLICY IF EXISTS favorites_self_insert ON public.favorites;
DROP POLICY IF EXISTS favorites_self_delete ON public.favorites;

-- Membership is the prerequisite for all member-facing data. This policy exposes only
-- the current user's own membership row; subqueries in other policies use the same row.
CREATE POLICY memberships_self_read ON public.community_memberships
FOR SELECT TO authenticated
USING (user_id = (SELECT public.current_profile_id()));

CREATE POLICY community_settings_member_read ON public.community_settings
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);

-- ADR-P09: active members see active-member profiles and minimum author identity
-- needed for published historical bylines. Suspended users can read their own profile.
CREATE POLICY profiles_member_read ON public.profiles
FOR SELECT TO authenticated
USING (
  id = (SELECT public.current_profile_id())
  OR (
    EXISTS (
      SELECT 1 FROM public.community_memberships AS viewer
      WHERE viewer.user_id = (SELECT public.current_profile_id()) AND viewer.status = 'active'
    )
    AND (
      public.profiles.directory_visible = true
      OR EXISTS (
        SELECT 1 FROM public.posts AS authored
        WHERE authored.author_id = public.profiles.id
          AND authored.status = 'published' AND authored.deleted_at IS NULL
      )
    )
  )
);
-- Suspended members may update only their own display fields; column grants enforce this.
CREATE POLICY profiles_self_update ON public.profiles
FOR UPDATE TO authenticated
USING (
  id = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id())
      AND m.status IN ('active', 'suspended')
  )
)
WITH CHECK (
  id = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id())
      AND m.status IN ('active', 'suspended')
  )
);

CREATE POLICY membership_events_self_read ON public.membership_events
FOR SELECT TO authenticated USING (user_id = (SELECT public.current_profile_id()));
CREATE POLICY member_permissions_self_read ON public.member_permissions
FOR SELECT TO authenticated USING (user_id = (SELECT public.current_profile_id()));
CREATE POLICY member_permission_events_self_read ON public.member_permission_events
FOR SELECT TO authenticated USING (user_id = (SELECT public.current_profile_id()));

CREATE POLICY categories_member_read ON public.categories
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.community_memberships AS m
          WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY tags_member_read ON public.tags
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.community_memberships AS m
          WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

-- ADR-P07 ACCEPTED: an active author can see their own drafts and soft-deleted posts.
-- Other active members can see non-deleted published posts even when the author is
-- suspended/removed. The author's own member-area access requires active membership.
CREATE POLICY posts_member_read ON public.posts
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND (
    author_id = (SELECT public.current_profile_id())
    OR (
      deleted_at IS NULL
      AND status = 'published'
      AND visibility IN ('members', 'public')
    )
  )
);
CREATE POLICY posts_author_insert ON public.posts
FOR INSERT TO authenticated
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND visibility = 'members'
  AND status IN ('draft', 'published')
  AND deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts'
      AND p.is_active = true
  )
);
-- Do not require deleted_at IS NULL in WITH CHECK: authors must be able to
-- soft-delete and later restore their own post. The SELECT policy exposes deleted
-- rows only to that active author, and non-authors never see them.
CREATE POLICY posts_author_update ON public.posts
FOR UPDATE TO authenticated
USING (
  author_id = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts'
      AND p.is_active = true
  )
)
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND visibility = 'members'
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts'
      AND p.is_active = true
  )
);

CREATE POLICY post_revisions_visible_read ON public.post_revisions
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.posts AS p
    WHERE p.id = post_id
      AND (
        p.author_id = (SELECT public.current_profile_id())
        OR (
          p.deleted_at IS NULL
          AND p.status = 'published'
          AND p.visibility IN ('members', 'public')
        )
      )
  )
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);
CREATE POLICY post_revisions_author_insert ON public.post_revisions
FOR INSERT TO authenticated
WITH CHECK (
  changed_by = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.posts AS p
    WHERE p.id = post_id AND p.author_id = (SELECT public.current_profile_id()) AND p.deleted_at IS NULL
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts' AND p.is_active = true
  )
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);

CREATE POLICY post_tags_visible_read ON public.post_tags
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.posts AS p
          WHERE p.id = post_id AND p.deleted_at IS NULL
            AND (p.author_id = (SELECT public.current_profile_id()) OR p.status = 'published'))
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY post_tags_author_insert ON public.post_tags
FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (SELECT 1 FROM public.posts AS p
          WHERE p.id = post_id AND p.author_id = (SELECT public.current_profile_id()) AND p.deleted_at IS NULL)
  AND EXISTS (SELECT 1 FROM public.member_permissions AS p
              WHERE p.user_id = (SELECT public.current_profile_id())
                AND p.permission_code = 'publish_posts' AND p.is_active = true)
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY post_tags_author_delete ON public.post_tags
FOR DELETE TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.posts AS p
          WHERE p.id = post_id AND p.author_id = (SELECT public.current_profile_id()))
  AND EXISTS (SELECT 1 FROM public.member_permissions AS p
              WHERE p.user_id = (SELECT public.current_profile_id())
                AND p.permission_code = 'publish_posts' AND p.is_active = true)
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

-- Active authors can see their own soft-deleted comments to support recovery.
-- Other members see only non-deleted comments on visible, published posts.
CREATE POLICY comments_visible_read ON public.comments
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND (
    author_id = (SELECT public.current_profile_id())
    OR (
      deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.posts AS p
        WHERE p.id = post_id AND p.deleted_at IS NULL
          AND p.status = 'published' AND p.visibility IN ('members', 'public')
      )
    )
  )
);
CREATE POLICY comments_member_insert ON public.comments
FOR INSERT TO authenticated
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.posts AS p
    WHERE p.id = post_id AND p.deleted_at IS NULL
      AND p.status = 'published'
      AND p.visibility IN ('members', 'public')
      AND (
        p.visibility = 'members'
        OR EXISTS (
          SELECT 1 FROM public.community_settings AS settings
          WHERE settings.setting_id = 1 AND settings.public_posts_enabled = true
        )
      )
  )
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);
-- No deleted_at IS NULL predicate here: an active author can restore their own
-- soft-deleted comment; the read policy above hides it from all other members.
CREATE POLICY comments_author_update ON public.comments
FOR UPDATE TO authenticated
USING (
  author_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
)
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

CREATE POLICY favorites_self_read ON public.favorites
FOR SELECT TO authenticated
USING (
  user_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY favorites_self_insert ON public.favorites
FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
  AND EXISTS (SELECT 1 FROM public.posts AS p
              WHERE p.id = post_id
                AND p.status = 'published'
                AND p.visibility IN ('members', 'public')
                AND p.deleted_at IS NULL
                AND (
                  p.visibility = 'members'
                  OR EXISTS (
                    SELECT 1 FROM public.community_settings AS settings
                    WHERE settings.setting_id = 1 AND settings.public_posts_enabled = true
                  )
                ))
);
-- Even self-owned favorite deletion is a member-area operation in phase 1.
CREATE POLICY favorites_self_delete ON public.favorites
FOR DELETE TO authenticated
USING (
  user_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

-- -----------------------------------------------------------------------------
-- 6. Least-privilege grants. No grants are made to anon.
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.community_settings,
  public.profiles,
  public.invitations,
  public.invitation_events,
  public.community_memberships,
  public.membership_events,
  public.member_permissions,
  public.member_permission_events,
  public.categories,
  public.tags,
  public.posts,
  public.post_revisions,
  public.post_tags,
  public.comments,
  public.favorites
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.community_settings TO authenticated;
-- Expose only approved display columns; never expose auth_user_id/anonymization fields.
GRANT SELECT (id, username, display_name, avatar_url, bio, created_at)
  ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url, bio)
  ON TABLE public.profiles TO authenticated;
GRANT SELECT ON TABLE public.community_memberships TO authenticated;
GRANT SELECT ON TABLE public.membership_events TO authenticated;
GRANT SELECT ON TABLE public.member_permissions TO authenticated;
GRANT SELECT ON TABLE public.member_permission_events TO authenticated;
-- Categories/tags are read-only to browser clients. Seed through reviewed migrations;
-- dynamic taxonomy management requires a separate trusted TAX-01 operation.
GRANT SELECT ON TABLE public.categories, public.tags TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.posts TO authenticated;
GRANT SELECT, INSERT ON TABLE public.post_revisions TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.post_tags TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.comments TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.favorites TO authenticated;

COMMIT;

-- -----------------------------------------------------------------------------
-- 7. Invitation claim transaction design (pseudocode - NOT executable SQL)
-- -----------------------------------------------------------------------------
-- Generate a random high-entropy token in trusted application code, return it once,
-- store only SHA-256(token) in invitations.token_hash. Pending invitations store only
-- HMAC-SHA-256(normalized_verified_email, server_secret); never use an unkeyed email hash.
-- Before User Created is only a pre-check for NEW Auth identities; it does not consume an invite.
-- Existing Auth identities do not invoke that Hook. Both paths call the same trusted claim transaction.
-- Within ONE trusted database transaction:
--   Resolve current auth.uid() from the verified session and read the confirmed email from
--   the authoritative Auth identity record; do not trust request-body email/profile_id/author_id.
--   Find the Profile mapped to this Auth user or create a stable Profile if none exists.
--   Verify the confirmed email matches the pending invitation HMAC.
--   If a previously removed member rejoins through a new invitation, reuse the original Profile ID.
--   Do not revive a profile already deleted/irreversibly anonymized.
--   UPDATE public.invitations
--      SET claimed_by = :profile_id, claimed_at = now(),
--          bound_contact_type = NULL, bound_contact_hash = NULL
--    WHERE token_hash = :sha256_hex
--      AND binding_mode = 'verified_primary_contact'
--      AND bound_contact_hash = :verified_primary_contact_hmac
--      AND claimed_by IS NULL AND claimed_at IS NULL
--      AND revoked_at IS NULL AND expired_at IS NULL AND expires_at > now()
--   RETURNING id, created_by;
--   If no row returned: ROLLBACK and reject with a non-enumerating error.
--   INSERT public.community_memberships(user_id,status,join_method,invitation_id)
--   VALUES (:profile_id,'active','invitation',:invitation_id);
--   UPDATE public.profiles SET directory_visible = true WHERE id = :profile_id;
--   (Every trusted membership status transition must update directory_visible in the same transaction.)
--   INSERT/activate member_permissions(user_id,permission_code,is_active,grant_source,granted_by)
--   VALUES (:profile_id,'publish_posts',true,'invite_default',:inviter_profile_id)
--   ON CONFLICT (user_id,permission_code) DO UPDATE ...;
--   INSERT invitation_events(... 'claimed', actor_id, subject_user_id ...), using profile IDs;
--   INSERT membership_events(... 'joined' ...);
--   INSERT member_permission_events(... 'granted','invite_default' ...);
-- Commit. All writes and the conditional invitation claim must succeed together.
-- Expiry worker sets expired_at, clears contact HMAC/type and appends 'expired' in one transaction.
-- Revocation clears contact HMAC/type and appends 'revoked' in the same transaction.
-- HMAC key rotation revokes every pending invitation and clears its contact HMAC/type; users re-invite.
-- Do not expose a direct browser write path for these tables.
)
      OR ((claimed_at IS NOT NULL OR revoked_at IS NOT NULL OR expired_at IS NOT NULL)
          AND bound_contact_type IS NULL AND bound_contact_hash IS NULL)
    ))
    OR (binding_mode = 'unbound' AND bound_contact_type IS NULL AND bound_contact_hash IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS invitations_creator_created_idx
  ON public.invitations (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS invitations_pending_expiry_idx
  ON public.invitations (expires_at)
  WHERE claimed_at IS NULL AND revoked_at IS NULL;

-- Append-only invitation audit. Both actor and subject point to stable tombstone profiles.
CREATE TABLE IF NOT EXISTS public.invitation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id uuid NOT NULL REFERENCES public.invitations(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('created', 'claimed', 'revoked')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  subject_user_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invitation_events_invitation_created_idx
  ON public.invitation_events (invitation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.community_memberships (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'removed')),
  join_method text NOT NULL
    CHECK (join_method IN ('invitation', 'self_registration', 'admin_added')),
  invitation_id uuid UNIQUE REFERENCES public.invitations(id) ON DELETE RESTRICT,
  joined_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memberships_invitation_consistency CHECK (
    (join_method = 'invitation' AND invitation_id IS NOT NULL)
    OR (join_method <> 'invitation' AND invitation_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS memberships_status_joined_idx
  ON public.community_memberships (status, joined_at DESC);

-- Audit subjects and actors reference stable profiles; tombstone profiles are retained.
CREATE TABLE IF NOT EXISTS public.membership_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('joined', 'suspended', 'reactivated', 'removed')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('invitation', 'admin_action', 'self_registration', 'system')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS membership_events_user_created_idx
  ON public.membership_events (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.member_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  permission_code text NOT NULL CHECK (permission_code IN ('publish_posts', 'manage_members')),
  is_active boolean NOT NULL DEFAULT true,
  grant_source text NOT NULL CHECK (grant_source IN ('invite_default', 'admin_grant', 'qualification', 'owner_setup', 'system')),
  granted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  revoke_reason text,
  CONSTRAINT member_permissions_user_code_unique UNIQUE (user_id, permission_code),
  CONSTRAINT member_permissions_revocation_consistency CHECK (
    (is_active AND revoked_at IS NULL)
    OR (NOT is_active AND revoked_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS member_permissions_active_lookup_idx
  ON public.member_permissions (user_id, permission_code)
  WHERE is_active;

CREATE TABLE IF NOT EXISTS public.member_permission_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  permission_code text NOT NULL CHECK (permission_code IN ('publish_posts', 'manage_members')),
  action text NOT NULL CHECK (action IN ('granted', 'revoked')),
  grant_source text NOT NULL CHECK (grant_source IN ('invite_default', 'admin_grant', 'qualification', 'owner_setup', 'system')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS member_permission_events_user_created_idx
  ON public.member_permission_events (user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Content tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  parent_id uuid REFERENCES public.categories(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_name_nonempty CHECK (length(btrim(name)) > 0)
);
CREATE INDEX IF NOT EXISTS categories_parent_idx ON public.categories (parent_id);

CREATE TABLE IF NOT EXISTS public.tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tags_name_nonempty CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title text NOT NULL,
  slug text NOT NULL,
  content_markdown text NOT NULL,
  excerpt text,
  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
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
CREATE UNIQUE INDEX IF NOT EXISTS posts_slug_live_uidx
  ON public.posts (lower(slug)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_author_status_updated_idx
  ON public.posts (author_id, status, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_member_feed_idx
  ON public.posts (published_at DESC, id DESC)
  WHERE status = 'published' AND visibility = 'members' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_category_published_idx
  ON public.posts (category_id, published_at DESC)
  WHERE status = 'published' AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.post_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  title text NOT NULL,
  content_markdown text NOT NULL,
  excerpt text,
  changed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  change_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT post_revisions_post_revision_unique UNIQUE (post_id, revision_no)
);
CREATE INDEX IF NOT EXISTS post_revisions_post_created_idx
  ON public.post_revisions (post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.post_tags (
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES public.tags(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, tag_id)
);
CREATE INDEX IF NOT EXISTS post_tags_tag_post_idx ON public.post_tags (tag_id, post_id);

CREATE TABLE IF NOT EXISTS public.comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  parent_id uuid,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT comments_content_nonempty CHECK (length(btrim(content)) > 0),
  CONSTRAINT comments_id_post_unique UNIQUE (id, post_id),
  CONSTRAINT comments_parent_same_post_fk
    FOREIGN KEY (parent_id, post_id)
    REFERENCES public.comments (id, post_id)
    ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS comments_post_created_idx
  ON public.comments (post_id, created_at ASC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS comments_author_created_idx
  ON public.comments (author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.favorites (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS favorites_user_created_idx
  ON public.favorites (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS favorites_post_idx ON public.favorites (post_id);

-- -----------------------------------------------------------------------------
-- 4. Small SECURITY INVOKER trigger functions (no SECURITY DEFINER functions)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS community_settings_set_updated_at ON public.community_settings;
CREATE TRIGGER community_settings_set_updated_at BEFORE UPDATE ON public.community_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS community_memberships_set_updated_at ON public.community_memberships;
CREATE TRIGGER community_memberships_set_updated_at BEFORE UPDATE ON public.community_memberships
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS categories_set_updated_at ON public.categories;
CREATE TRIGGER categories_set_updated_at BEFORE UPDATE ON public.categories
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS posts_set_updated_at ON public.posts;
CREATE TRIGGER posts_set_updated_at BEFORE UPDATE ON public.posts
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS comments_set_updated_at ON public.comments;
CREATE TRIGGER comments_set_updated_at BEFORE UPDATE ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_public_posts_setting()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_public_enabled boolean;
BEGIN
  SELECT s.public_posts_enabled
    INTO v_public_enabled
    FROM public.community_settings AS s
   WHERE s.setting_id = 1;

  IF NEW.visibility = 'public' AND COALESCE(v_public_enabled, false) = false THEN
    RAISE EXCEPTION 'Public post publishing is disabled for this community'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS posts_enforce_public_posts_setting ON public.posts;
CREATE TRIGGER posts_enforce_public_posts_setting
BEFORE INSERT OR UPDATE OF visibility ON public.posts
FOR EACH ROW EXECUTE FUNCTION public.enforce_public_posts_setting();

CREATE OR REPLACE FUNCTION public.enforce_comment_reply_depth_one()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_parent_parent_id uuid;
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    SELECT c.parent_id
      INTO v_parent_parent_id
      FROM public.comments AS c
     WHERE c.id = NEW.parent_id
       AND c.post_id = NEW.post_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent comment must belong to the same post'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF v_parent_parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'Only one reply level is supported'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS comments_enforce_reply_depth_one ON public.comments;
CREATE TRIGGER comments_enforce_reply_depth_one
BEFORE INSERT OR UPDATE OF parent_id, post_id ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.enforce_comment_reply_depth_one();

CREATE OR REPLACE FUNCTION public.prevent_comment_identity_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.post_id IS DISTINCT FROM OLD.post_id
     OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
    RAISE EXCEPTION 'Comment post_id and author_id are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS comments_prevent_identity_change ON public.comments;
CREATE TRIGGER comments_prevent_identity_change
BEFORE UPDATE ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.prevent_comment_identity_change();

-- Functions are intended only for trigger execution; do not expose as callable API methods.
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_public_posts_setting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_comment_reply_depth_one() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_comment_identity_change() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. RLS on every public table
-- -----------------------------------------------------------------------------
ALTER TABLE public.community_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_permission_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;

-- Clear only the named policies so this reference script can be reviewed/reapplied in an isolated DB.
DROP POLICY IF EXISTS community_settings_member_read ON public.community_settings;
DROP POLICY IF EXISTS profiles_member_read ON public.profiles;
DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
DROP POLICY IF EXISTS memberships_self_read ON public.community_memberships;
DROP POLICY IF EXISTS membership_events_self_read ON public.membership_events;
DROP POLICY IF EXISTS member_permissions_self_read ON public.member_permissions;
DROP POLICY IF EXISTS member_permission_events_self_read ON public.member_permission_events;
DROP POLICY IF EXISTS categories_member_read ON public.categories;
DROP POLICY IF EXISTS tags_member_read ON public.tags;
DROP POLICY IF EXISTS posts_member_read ON public.posts;
DROP POLICY IF EXISTS posts_author_insert ON public.posts;
DROP POLICY IF EXISTS posts_author_update ON public.posts;
DROP POLICY IF EXISTS post_revisions_visible_read ON public.post_revisions;
DROP POLICY IF EXISTS post_revisions_author_insert ON public.post_revisions;
DROP POLICY IF EXISTS post_tags_visible_read ON public.post_tags;
DROP POLICY IF EXISTS post_tags_author_insert ON public.post_tags;
DROP POLICY IF EXISTS post_tags_author_delete ON public.post_tags;
DROP POLICY IF EXISTS comments_visible_read ON public.comments;
DROP POLICY IF EXISTS comments_member_insert ON public.comments;
DROP POLICY IF EXISTS comments_author_update ON public.comments;
DROP POLICY IF EXISTS favorites_self_read ON public.favorites;
DROP POLICY IF EXISTS favorites_self_insert ON public.favorites;
DROP POLICY IF EXISTS favorites_self_delete ON public.favorites;

-- Membership is the prerequisite for all member-facing data. This policy exposes only
-- the current user's own membership row; subqueries in other policies use the same row.
CREATE POLICY memberships_self_read ON public.community_memberships
FOR SELECT TO authenticated
USING (user_id = (SELECT public.current_profile_id()));

CREATE POLICY community_settings_member_read ON public.community_settings
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);

-- ADR-P09: active members see active-member profiles and minimum author identity
-- needed for published historical bylines. Suspended users can read their own profile.
CREATE POLICY profiles_member_read ON public.profiles
FOR SELECT TO authenticated
USING (
  id = (SELECT public.current_profile_id())
  OR (
    EXISTS (
      SELECT 1 FROM public.community_memberships AS viewer
      WHERE viewer.user_id = (SELECT public.current_profile_id()) AND viewer.status = 'active'
    )
    AND (
      public.profiles.directory_visible = true
      OR EXISTS (
        SELECT 1 FROM public.posts AS authored
        WHERE authored.author_id = public.profiles.id
          AND authored.status = 'published' AND authored.deleted_at IS NULL
      )
    )
  )
);
-- Suspended members may update only their own display fields; column grants enforce this.
CREATE POLICY profiles_self_update ON public.profiles
FOR UPDATE TO authenticated
USING (
  id = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id())
      AND m.status IN ('active', 'suspended')
  )
)
WITH CHECK (
  id = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id())
      AND m.status IN ('active', 'suspended')
  )
);

CREATE POLICY membership_events_self_read ON public.membership_events
FOR SELECT TO authenticated USING (user_id = (SELECT public.current_profile_id()));
CREATE POLICY member_permissions_self_read ON public.member_permissions
FOR SELECT TO authenticated USING (user_id = (SELECT public.current_profile_id()));
CREATE POLICY member_permission_events_self_read ON public.member_permission_events
FOR SELECT TO authenticated USING (user_id = (SELECT public.current_profile_id()));

CREATE POLICY categories_member_read ON public.categories
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.community_memberships AS m
          WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY tags_member_read ON public.tags
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.community_memberships AS m
          WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

-- ADR-P07 ACCEPTED: an active author can see their own drafts and soft-deleted posts.
-- Other active members can see non-deleted published posts even when the author is
-- suspended/removed. The author's own member-area access requires active membership.
CREATE POLICY posts_member_read ON public.posts
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND (
    author_id = (SELECT public.current_profile_id())
    OR (
      deleted_at IS NULL
      AND status = 'published'
      AND visibility IN ('members', 'public')
    )
  )
);
CREATE POLICY posts_author_insert ON public.posts
FOR INSERT TO authenticated
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND visibility = 'members'
  AND status IN ('draft', 'published')
  AND deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts'
      AND p.is_active = true
  )
);
-- Do not require deleted_at IS NULL in WITH CHECK: authors must be able to
-- soft-delete and later restore their own post. The SELECT policy exposes deleted
-- rows only to that active author, and non-authors never see them.
CREATE POLICY posts_author_update ON public.posts
FOR UPDATE TO authenticated
USING (
  author_id = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts'
      AND p.is_active = true
  )
)
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND visibility = 'members'
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts'
      AND p.is_active = true
  )
);

CREATE POLICY post_revisions_visible_read ON public.post_revisions
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.posts AS p
    WHERE p.id = post_id
      AND (
        p.author_id = (SELECT public.current_profile_id())
        OR (
          p.deleted_at IS NULL
          AND p.status = 'published'
          AND p.visibility IN ('members', 'public')
        )
      )
  )
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);
CREATE POLICY post_revisions_author_insert ON public.post_revisions
FOR INSERT TO authenticated
WITH CHECK (
  changed_by = (SELECT public.current_profile_id())
  AND EXISTS (
    SELECT 1 FROM public.posts AS p
    WHERE p.id = post_id AND p.author_id = (SELECT public.current_profile_id()) AND p.deleted_at IS NULL
  )
  AND EXISTS (
    SELECT 1 FROM public.member_permissions AS p
    WHERE p.user_id = (SELECT public.current_profile_id())
      AND p.permission_code = 'publish_posts' AND p.is_active = true
  )
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);

CREATE POLICY post_tags_visible_read ON public.post_tags
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.posts AS p
          WHERE p.id = post_id AND p.deleted_at IS NULL
            AND (p.author_id = (SELECT public.current_profile_id()) OR p.status = 'published'))
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY post_tags_author_insert ON public.post_tags
FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (SELECT 1 FROM public.posts AS p
          WHERE p.id = post_id AND p.author_id = (SELECT public.current_profile_id()) AND p.deleted_at IS NULL)
  AND EXISTS (SELECT 1 FROM public.member_permissions AS p
              WHERE p.user_id = (SELECT public.current_profile_id())
                AND p.permission_code = 'publish_posts' AND p.is_active = true)
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY post_tags_author_delete ON public.post_tags
FOR DELETE TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.posts AS p
          WHERE p.id = post_id AND p.author_id = (SELECT public.current_profile_id()))
  AND EXISTS (SELECT 1 FROM public.member_permissions AS p
              WHERE p.user_id = (SELECT public.current_profile_id())
                AND p.permission_code = 'publish_posts' AND p.is_active = true)
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

-- Active authors can see their own soft-deleted comments to support recovery.
-- Other members see only non-deleted comments on visible, published posts.
CREATE POLICY comments_visible_read ON public.comments
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
  AND (
    author_id = (SELECT public.current_profile_id())
    OR (
      deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.posts AS p
        WHERE p.id = post_id AND p.deleted_at IS NULL
          AND p.status = 'published' AND p.visibility IN ('members', 'public')
      )
    )
  )
);
CREATE POLICY comments_member_insert ON public.comments
FOR INSERT TO authenticated
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.posts AS p
    WHERE p.id = post_id AND p.deleted_at IS NULL
      AND p.status = 'published'
      AND p.visibility IN ('members', 'public')
      AND (
        p.visibility = 'members'
        OR EXISTS (
          SELECT 1 FROM public.community_settings AS settings
          WHERE settings.setting_id = 1 AND settings.public_posts_enabled = true
        )
      )
  )
  AND EXISTS (
    SELECT 1 FROM public.community_memberships AS m
    WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active'
  )
);
-- No deleted_at IS NULL predicate here: an active author can restore their own
-- soft-deleted comment; the read policy above hides it from all other members.
CREATE POLICY comments_author_update ON public.comments
FOR UPDATE TO authenticated
USING (
  author_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
)
WITH CHECK (
  author_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

CREATE POLICY favorites_self_read ON public.favorites
FOR SELECT TO authenticated
USING (
  user_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);
CREATE POLICY favorites_self_insert ON public.favorites
FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
  AND EXISTS (SELECT 1 FROM public.posts AS p
              WHERE p.id = post_id
                AND p.status = 'published'
                AND p.visibility IN ('members', 'public')
                AND p.deleted_at IS NULL
                AND (
                  p.visibility = 'members'
                  OR EXISTS (
                    SELECT 1 FROM public.community_settings AS settings
                    WHERE settings.setting_id = 1 AND settings.public_posts_enabled = true
                  )
                ))
);
-- Even self-owned favorite deletion is a member-area operation in phase 1.
CREATE POLICY favorites_self_delete ON public.favorites
FOR DELETE TO authenticated
USING (
  user_id = (SELECT public.current_profile_id())
  AND EXISTS (SELECT 1 FROM public.community_memberships AS m
              WHERE m.user_id = (SELECT public.current_profile_id()) AND m.status = 'active')
);

-- -----------------------------------------------------------------------------
-- 6. Least-privilege grants. No grants are made to anon.
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.community_settings,
  public.profiles,
  public.invitations,
  public.invitation_events,
  public.community_memberships,
  public.membership_events,
  public.member_permissions,
  public.member_permission_events,
  public.categories,
  public.tags,
  public.posts,
  public.post_revisions,
  public.post_tags,
  public.comments,
  public.favorites
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.community_settings TO authenticated;
-- Expose only approved display columns; never expose auth_user_id/anonymization fields.
GRANT SELECT (id, username, display_name, avatar_url, bio, created_at)
  ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url, bio)
  ON TABLE public.profiles TO authenticated;
GRANT SELECT ON TABLE public.community_memberships TO authenticated;
GRANT SELECT ON TABLE public.membership_events TO authenticated;
GRANT SELECT ON TABLE public.member_permissions TO authenticated;
GRANT SELECT ON TABLE public.member_permission_events TO authenticated;
-- Categories/tags are read-only to browser clients. Seed through reviewed migrations;
-- dynamic taxonomy management requires a separate trusted TAX-01 operation.
GRANT SELECT ON TABLE public.categories, public.tags TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.posts TO authenticated;
GRANT SELECT, INSERT ON TABLE public.post_revisions TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.post_tags TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.comments TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.favorites TO authenticated;

COMMIT;

-- -----------------------------------------------------------------------------
-- 7. Invitation claim transaction design (pseudocode - NOT executable SQL)
-- -----------------------------------------------------------------------------
-- Generate a random high-entropy token in trusted application code, return it once,
-- store only SHA-256(token) in invitations.token_hash. Compute contact fingerprint as
-- HMAC-SHA-256(normalized_contact, server_secret); never use an unkeyed low-entropy hash.
-- Within ONE trusted database transaction:
--   Resolve/create a stable profile for auth.uid() inside the trusted transaction.
--   Verify the Auth provider's verified primary contact; compute server-side
--   HMAC-SHA-256(normalized_contact, secret). Never accept profile_id/auth_user_id
--   from the request body as an authorization fact.
--   UPDATE public.invitations
--      SET claimed_by = :profile_id, claimed_at = now()
--    WHERE token_hash = :sha256_hex
--      AND binding_mode = 'verified_primary_contact'
--      AND bound_contact_hash = :verified_primary_contact_hmac
--      AND claimed_by IS NULL AND claimed_at IS NULL
--      AND revoked_at IS NULL AND expires_at > now()
--   RETURNING id, created_by;
--   If no row returned: ROLLBACK and reject with a non-enumerating error.
--   INSERT public.community_memberships(user_id,status,join_method,invitation_id)
--   VALUES (:profile_id,'active','invitation',:invitation_id);
--   UPDATE public.profiles SET directory_visible = true WHERE id = :profile_id;
--   (Every trusted membership status transition must update directory_visible in the same transaction.)
--   INSERT/activate member_permissions(user_id,permission_code,is_active,grant_source,granted_by)
--   VALUES (:profile_id,'publish_posts',true,'invite_default',:inviter_profile_id)
--   ON CONFLICT (user_id,permission_code) DO UPDATE ...;
--   INSERT invitation_events(... 'claimed', actor_id, subject_user_id ...), using profile IDs;
--   INSERT membership_events(... 'joined' ...);
--   INSERT member_permission_events(... 'granted','invite_default' ...);
-- Commit. All writes and the conditional invitation claim must succeed together.
-- Invitation creation/revocation likewise append 'created'/'revoked' events
-- in the same transaction as the invitation row change.
-- Do not expose a direct browser write path for these tables.
