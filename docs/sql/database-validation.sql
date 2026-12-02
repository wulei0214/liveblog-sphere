-- LiveBlog Sphere schema inspection / validation queries
-- Read-only checks for an isolated database after reviewed migrations have been applied.
-- This file is not a migration and does not create test users or change data.

-- 1. Verify RLS status for public business tables.
SELECT n.nspname AS schema_name, c.relname AS table_name,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY c.relname;

-- 2. Inspect table and column grants. profiles must expose only approved display columns.
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
ORDER BY table_name, grantee, privilege_type;

SELECT grantee, table_name, column_name, privilege_type
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND table_name = 'profiles'
ORDER BY grantee, column_name, privilege_type;

-- 3. Inspect RLS policies. Business predicates must use current_profile_id(), not auth.uid().
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 4. Identity topology: profiles.auth_user_id must be the only FK to auth.users.
SELECT conrelid::regclass AS referencing_table,
       a.attname AS referencing_column,
       confrelid::regclass AS referenced_table,
       af.attname AS referenced_column,
       pg_get_constraintdef(c.oid) AS fk_definition
FROM pg_constraint AS c
JOIN pg_attribute AS a
  ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
JOIN pg_attribute AS af
  ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
WHERE c.contype = 'f' AND c.confrelid = 'auth.users'::regclass;

-- Expected: exactly public.profiles.auth_user_id -> auth.users.id ON DELETE SET NULL.
-- Any other business/audit FK to auth.users is a schema regression.

-- A business profile without an Auth identity must not remain an active member.
-- This catches direct/out-of-band Auth deletion that bypassed the tombstone workflow.
SELECT p.id, p.is_anonymized, m.status
FROM public.profiles AS p
JOIN public.community_memberships AS m ON m.user_id = p.id
WHERE p.auth_user_id IS NULL AND m.status = 'active';

-- 5. Verify partial uniqueness for currently linked Auth identities.
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'profiles'
  AND indexname = 'profiles_auth_user_id_uidx';

-- 6. Verify current_profile_id() security attributes and role execution.
SELECT p.oid::regprocedure AS function_name,
       pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'current_profile_id';

-- Expected: owner=postgres; SECURITY DEFINER=true; search_path=""; authenticated=true; anon=false.
-- Inspect PUBLIC ACL explicitly and run Supabase Advisors in the target isolated project.

-- 7. profiles must not contain raw email/phone columns.
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'profiles'
  AND lower(column_name) IN ('email', 'phone', 'phone_number', 'mobile');

-- Expected: zero rows. Auth credentials remain in the Auth provider.

-- 8. Invitation integrity and verified-contact binding. V1.1 keeps HMAC only while pending.
SELECT id, binding_mode, bound_contact_type, claimed_at, revoked_at, expired_at
FROM public.invitations
WHERE num_nonnulls(claimed_at, revoked_at, expired_at) > 1
   OR ((claimed_by IS NULL) <> (claimed_at IS NULL))
   OR ((revoked_by IS NULL) <> (revoked_at IS NULL))
   OR (binding_mode = 'verified_primary_contact'
       AND ((claimed_at IS NULL AND revoked_at IS NULL AND expired_at IS NULL
             AND (bound_contact_type <> 'email' OR bound_contact_hash IS NULL
                  OR bound_contact_hash !~ '^[0-9a-f]{64}

-- 9. Membership/invitation integrity. Both claimed_by and membership.user_id are profile IDs.
SELECT m.user_id, m.invitation_id, i.claimed_by
FROM public.community_memberships AS m
LEFT JOIN public.invitations AS i ON i.id = m.invitation_id
WHERE (m.join_method = 'invitation'
       AND (i.id IS NULL OR i.claimed_by IS DISTINCT FROM m.user_id))
   OR (m.join_method <> 'invitation' AND m.invitation_id IS NOT NULL);

-- 10. Permission integrity.
SELECT id, user_id, permission_code
FROM public.member_permissions
WHERE (is_active AND revoked_at IS NOT NULL)
   OR (NOT is_active AND revoked_at IS NULL);

-- 11. Content integrity and retained historical authorship.
SELECT id, author_id, status, visibility, published_at
FROM public.posts
WHERE visibility NOT IN ('members', 'public')
   OR (status = 'published' AND published_at IS NULL);

-- Published posts of suspended/removed authors remain available to other active members.
SELECT p.id, p.author_id, m.status AS author_membership_status
FROM public.posts AS p
LEFT JOIN public.community_memberships AS m ON m.user_id = p.author_id
WHERE p.status = 'published' AND p.deleted_at IS NULL
  AND (m.user_id IS NULL OR m.status <> 'active');

-- 12. Audit subject/actor FKs must point to profiles, not Auth identities.
SELECT c.conrelid::regclass AS table_name, a.attname AS column_name,
       c.confrelid::regclass AS referenced_table,
       pg_get_constraintdef(c.oid) AS fk_definition
FROM pg_constraint AS c
JOIN pg_attribute AS a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND c.conrelid IN (
    'public.membership_events'::regclass,
    'public.member_permission_events'::regclass,
    'public.invitation_events'::regclass
  )
ORDER BY table_name, column_name;

-- 13. Invitation audit must have RLS enabled and no client-facing policy.
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled,
       EXISTS (
         SELECT 1 FROM pg_policies AS p
         WHERE p.schemaname = 'public' AND p.tablename = c.relname
       ) AS has_client_policy
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'invitation_events';

-- 14. Verify community_settings updated_at trigger.
SELECT trigger_name, event_manipulation, action_timing
FROM information_schema.triggers
WHERE event_object_schema = 'public'
  AND event_object_table = 'community_settings'
  AND trigger_name = 'community_settings_set_updated_at';

-- 15. Verify the internal directory projection matches current membership status.
-- Expected: zero rows. Trusted membership transactions must update both records atomically.
SELECT p.id, p.directory_visible, m.status
FROM public.profiles AS p
LEFT JOIN public.community_memberships AS m ON m.user_id = p.id
WHERE p.directory_visible IS DISTINCT FROM COALESCE(m.status = 'active', false);

-- 16. Column-level privilege check for the internal profile directory projection.
-- Expected for authenticated: both values are false. This catalog check does NOT prove
-- that a policy can reference the protected column at runtime; DB-05 must test that.
SELECT
  has_column_privilege('authenticated', 'public.profiles', 'directory_visible', 'SELECT')
    AS authenticated_can_select_directory_visible,
  has_column_privilege('authenticated', 'public.profiles', 'directory_visible', 'UPDATE')
    AS authenticated_can_update_directory_visible;

-- 18. PGroonga extension presence is a prerequisite check, not a search quality test.
SELECT extname FROM pg_extension WHERE extname = 'pgroonga';

-- 19. Runtime RLS tests must use SET LOCAL ROLE + JWT fixtures for anon, unjoined,
-- active reader, publisher, manager-only, suspended, removed and tombstone/rebound identity.
-- Explicitly verify authenticated can SELECT the approved profile directory fields while
-- lacking direct SELECT/UPDATE on directory_visible, even though profiles RLS predicates
-- reference that column. Do not solve a failure by granting directory_visible to clients;
-- redesign the policy/projection boundary and repeat the test instead.
-- For E (suspended) and F (removed), assert INSERT post_revisions, INSERT post_tags and
-- DELETE post_tags are rejected; after E is reactivated, only otherwise-authorized writes
-- succeed. Also verify favorites_self_delete follows the active-membership rule.
-- Assert positive AND negative outcomes for every table, RPC and Storage operation.
-- DB-03 tests new-Auth (Hook pre-check) and existing-Auth (Hook not invoked) acceptance
-- through the SAME invitation claim transaction; include removed-member rejoin.
-- Test moderate_content separately from manage_members/publish_posts, including author notice and appeal.
-- Claimed/revoked/expired invitations must have null bound_contact_type and bound_contact_hash.
-- Auth-only users without a claimed invitation cannot access directory, posts, comments or Storage.
-- Verify private post_media authorization and signed URL <= 120s (sensitive assets <= 60s).
-- Verify database + Storage object backup and joint restore; DB-only restore is insufficient.
))
         OR ((claimed_at IS NOT NULL OR revoked_at IS NOT NULL OR expired_at IS NOT NULL)
             AND (bound_contact_type IS NOT NULL OR bound_contact_hash IS NOT NULL))))
   OR (binding_mode = 'unbound'
       AND (bound_contact_type IS NOT NULL OR bound_contact_hash IS NOT NULL));

-- Phase-1 rule: no unbound invitations; terminal invitations retain no contact HMAC.
SELECT id FROM public.invitations
WHERE binding_mode <> 'verified_primary_contact'
   OR ((claimed_at IS NOT NULL OR revoked_at IS NOT NULL OR expired_at IS NOT NULL)
       AND (bound_contact_type IS NOT NULL OR bound_contact_hash IS NOT NULL));

-- 9. Membership/invitation integrity. Both claimed_by and membership.user_id are profile IDs.
SELECT m.user_id, m.invitation_id, i.claimed_by
FROM public.community_memberships AS m
LEFT JOIN public.invitations AS i ON i.id = m.invitation_id
WHERE (m.join_method = 'invitation'
       AND (i.id IS NULL OR i.claimed_by IS DISTINCT FROM m.user_id))
   OR (m.join_method <> 'invitation' AND m.invitation_id IS NOT NULL);

-- 10. Permission integrity.
SELECT id, user_id, permission_code
FROM public.member_permissions
WHERE (is_active AND revoked_at IS NOT NULL)
   OR (NOT is_active AND revoked_at IS NULL);

-- 11. Content integrity and retained historical authorship.
SELECT id, author_id, status, visibility, published_at
FROM public.posts
WHERE visibility NOT IN ('members', 'public')
   OR (status = 'published' AND published_at IS NULL);

-- Published posts of suspended/removed authors remain available to other active members.
SELECT p.id, p.author_id, m.status AS author_membership_status
FROM public.posts AS p
LEFT JOIN public.community_memberships AS m ON m.user_id = p.author_id
WHERE p.status = 'published' AND p.deleted_at IS NULL
  AND (m.user_id IS NULL OR m.status <> 'active');

-- 12. Audit subject/actor FKs must point to profiles, not Auth identities.
SELECT c.conrelid::regclass AS table_name, a.attname AS column_name,
       c.confrelid::regclass AS referenced_table,
       pg_get_constraintdef(c.oid) AS fk_definition
FROM pg_constraint AS c
JOIN pg_attribute AS a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND c.conrelid IN (
    'public.membership_events'::regclass,
    'public.member_permission_events'::regclass,
    'public.invitation_events'::regclass
  )
ORDER BY table_name, column_name;

-- 13. Invitation audit must have RLS enabled and no client-facing policy.
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled,
       EXISTS (
         SELECT 1 FROM pg_policies AS p
         WHERE p.schemaname = 'public' AND p.tablename = c.relname
       ) AS has_client_policy
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'invitation_events';

-- 14. Verify community_settings updated_at trigger.
SELECT trigger_name, event_manipulation, action_timing
FROM information_schema.triggers
WHERE event_object_schema = 'public'
  AND event_object_table = 'community_settings'
  AND trigger_name = 'community_settings_set_updated_at';

-- 15. Verify the internal directory projection matches current membership status.
-- Expected: zero rows. Trusted membership transactions must update both records atomically.
SELECT p.id, p.directory_visible, m.status
FROM public.profiles AS p
LEFT JOIN public.community_memberships AS m ON m.user_id = p.id
WHERE p.directory_visible IS DISTINCT FROM COALESCE(m.status = 'active', false);

-- 16. Column-level privilege check for the internal profile directory projection.
-- Expected for authenticated: both values are false. This catalog check does NOT prove
-- that a policy can reference the protected column at runtime; DB-05 must test that.
SELECT
  has_column_privilege('authenticated', 'public.profiles', 'directory_visible', 'SELECT')
    AS authenticated_can_select_directory_visible,
  has_column_privilege('authenticated', 'public.profiles', 'directory_visible', 'UPDATE')
    AS authenticated_can_update_directory_visible;

-- 17. Runtime RLS tests must use SET LOCAL ROLE + JWT fixtures for anon, unjoined,
-- active reader, publisher, manager-only, suspended, removed and tombstone/rebound identity.
-- Explicitly verify authenticated can SELECT the approved profile directory fields while
-- lacking direct SELECT/UPDATE on directory_visible, even though profiles RLS predicates
-- reference that column. Do not solve a failure by granting directory_visible to clients;
-- redesign the policy/projection boundary and repeat the test instead.
-- For E (suspended) and F (removed), assert INSERT post_revisions, INSERT post_tags and
-- DELETE post_tags are rejected; after E is reactivated, only otherwise-authorized writes
-- succeed. Also verify favorites_self_delete follows the active-membership rule.
-- Assert positive AND negative outcomes for every table, RPC and Storage operation.
