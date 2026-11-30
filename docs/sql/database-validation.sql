-- LiveBlog Sphere schema inspection / validation queries
-- Read-only examples for an isolated test database after migrations have been implemented.
-- This file is not a migration and does not create test users or change data.

-- 1. Verify all planned public business tables have RLS enabled.
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relname;

-- 2. Inspect grants on public business tables.
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'community_settings','profiles','invitations','community_memberships',
    'membership_events','member_permissions','member_permission_events',
    'categories','tags','posts','post_revisions','post_tags','comments','favorites'
  )
ORDER BY table_name, grantee, privilege_type;

-- 3. Inspect RLS policy definitions.
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 4. Invitation integrity: no invitation can be both claimed and revoked.
SELECT id
FROM public.invitations
WHERE (claimed_at IS NOT NULL AND revoked_at IS NOT NULL)
   OR ((claimed_by IS NULL) <> (claimed_at IS NULL))
   OR ((revoked_by IS NULL) <> (revoked_at IS NULL));

-- 5. Membership/invitation integrity: invitation memberships must reference a claimed invite.
SELECT m.user_id, m.invitation_id
FROM public.community_memberships AS m
LEFT JOIN public.invitations AS i ON i.id = m.invitation_id
WHERE (m.join_method = 'invitation'
       AND (i.id IS NULL OR i.claimed_by IS DISTINCT FROM m.user_id))
   OR (m.join_method <> 'invitation' AND m.invitation_id IS NOT NULL);

-- 6. Find invalid active permission states.
SELECT id, user_id, permission_code
FROM public.member_permissions
WHERE (is_active AND revoked_at IS NOT NULL)
   OR (NOT is_active AND revoked_at IS NULL);

-- 7. Find posts violating the default private-membership model.
SELECT id, author_id, status, visibility, published_at
FROM public.posts
WHERE visibility NOT IN ('members', 'public')
   OR (status = 'published' AND published_at IS NULL);

-- 8. Confirm no comment replies point to another reply (one-level maximum).
SELECT child.id, child.parent_id, parent.parent_id AS grandparent_id
FROM public.comments AS child
JOIN public.comments AS parent ON parent.id = child.parent_id
WHERE parent.parent_id IS NOT NULL;

-- 9. Confirm favorites are unique (the primary key should already guarantee it).
SELECT user_id, post_id, count(*)
FROM public.favorites
GROUP BY user_id, post_id
HAVING count(*) > 1;


-- 10. Confirm invitation audit events are protected by RLS and no client policy exists.
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       EXISTS (
         SELECT 1 FROM pg_policies AS p
         WHERE p.schemaname = 'public'
           AND p.tablename = c.relname
       ) AS has_client_policy
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'invitation_events';

-- 11. Confirm community_settings has its updated_at trigger.
SELECT trigger_name, event_manipulation, action_timing
FROM information_schema.triggers
WHERE event_object_schema = 'public'
  AND event_object_table = 'community_settings'
  AND trigger_name = 'community_settings_set_updated_at';
