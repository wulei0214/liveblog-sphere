-- =============================================================================
-- LiveBlog Sphere — POC 合成数据 seed
-- =============================================================================
-- 目标：独立 Supabase POC 项目。**仅合成数据**，任何真实姓名/邮箱/手机号/内容都禁止写入。
-- 前提：已执行 supabase/migrations/20261207000001_poc_identity_content_schema.sql。
-- 执行身份：postgres / service_role（需绕过 RLS 写入业务表）。
-- 幂等：全部使用固定 UUID + ON CONFLICT DO NOTHING，可重复执行。
--
-- 覆盖的验证身份矩阵（见 docs/poc/C1-01-execution-pack.md §2）：
--   owner / publisher / reader / manager(manage_members only) / moderator(moderate_content only)
--   / suspended / removed / anonymized(tombstone) / 无 profile 的 Auth-only 用户（见账号清单文档）
--
-- 说明：profiles.auth_user_id 一律为 NULL。POC 中需先创建真实 Auth 用户，
-- 再按 docs/poc/poc-test-accounts.md 的映射执行 UPDATE 绑定；禁止在 seed 里伪造 auth.users。
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. 社区设置（单例）
-- ---------------------------------------------------------------------------
INSERT INTO public.community_settings (setting_id, registration_mode, default_post_visibility, public_posts_enabled)
VALUES (1, 'invite_only', 'members', false)
ON CONFLICT (setting_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 1. Profiles（8 个合成主体；用户名统一 poc- 前缀，明确非真实）
-- ---------------------------------------------------------------------------
INSERT INTO public.profiles (id, auth_user_id, username, display_name, avatar_url, bio, is_anonymized, directory_visible, anonymized_at) VALUES
  ('11111111-1111-4111-8111-111111111111', NULL, 'poc-owner',     'POC Owner',      NULL, '合成数据：Owner 主体',        false, true,  NULL),
  ('22222222-2222-4222-8222-222222222222', NULL, 'poc-publisher', 'POC Publisher',  NULL, '合成数据：有发布权成员',      false, true,  NULL),
  ('33333333-3333-4333-8333-333333333333', NULL, 'poc-reader',    'POC Reader',     NULL, '合成数据：仅阅读成员',        false, true,  NULL),
  ('44444444-4444-4444-8444-444444444444', NULL, 'poc-manager',   'POC Manager',    NULL, '合成数据：仅 manage_members', false, true,  NULL),
  ('55555555-5555-4555-8555-555555555555', NULL, 'poc-moderator', 'POC Moderator',  NULL, '合成数据：仅 moderate_content', false, true, NULL),
  ('66666666-6666-4666-8666-666666666666', NULL, 'poc-suspended', 'POC Suspended',  NULL, '合成数据：暂停成员',          false, false, NULL),
  ('77777777-7777-4777-8777-777777777777', NULL, 'poc-removed',   'POC Removed',    NULL, '合成数据：移除成员',          false, false, NULL),
  ('88888888-8888-4888-8888-888888888888', NULL, 'poc-tombstone', '已注销成员',      NULL, NULL,                          true,  false, now())
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. 邀请（四态：pending / claimed / revoked / expired）
--    token_hash 为合成 64 位十六进制；POC 中不代表真实凭证。
-- ---------------------------------------------------------------------------
INSERT INTO public.invitations
  (id, token_hash, created_by, binding_mode, bound_contact_type, bound_contact_hash, expires_at, created_at, claimed_by, claimed_at, revoked_by, revoked_at, expired_at, note)
VALUES
  ('a0000000-0000-4000-8000-000000000001', repeat('a', 64), '11111111-1111-4111-8111-111111111111',
   'verified_primary_contact', 'email', repeat('1', 64), now() + interval '7 days', now() - interval '1 day',
   NULL, NULL, NULL, NULL, NULL, '合成：待领取'),
  ('a0000000-0000-4000-8000-000000000002', repeat('b', 64), '11111111-1111-4111-8111-111111111111',
   'verified_primary_contact', NULL, NULL, now() + interval '7 days', now() - interval '3 days',
   '33333333-3333-4333-8333-333333333333', now() - interval '1 day', NULL, NULL, NULL, '合成：已领取（终态已清 HMAC）'),
  ('a0000000-0000-4000-8000-000000000003', repeat('c', 64), '11111111-1111-4111-8111-111111111111',
   'verified_primary_contact', NULL, NULL, now() + interval '7 days', now() - interval '4 days',
   NULL, NULL, '11111111-1111-4111-8111-111111111111', now() - interval '2 days', NULL, '合成：已撤销（终态已清 HMAC）'),
  ('a0000000-0000-4000-8000-000000000004', repeat('d', 64), '11111111-1111-4111-8111-111111111111',
   'verified_primary_contact', NULL, NULL, now() - interval '1 day', now() - interval '8 days',
   NULL, NULL, NULL, NULL, now() - interval '1 day', '合成：已过期（终态已清 HMAC）')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. 成员关系（覆盖 active/suspended/removed 与两种 join_method）
-- ---------------------------------------------------------------------------
INSERT INTO public.community_memberships (user_id, status, join_method, invitation_id, joined_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'active',    'admin_added', NULL,                                   now() - interval '30 days'),
  ('22222222-2222-4222-8222-222222222222', 'active',    'admin_added', NULL,                                   now() - interval '28 days'),
  ('33333333-3333-4333-8333-333333333333', 'active',    'invitation',  'a0000000-0000-4000-8000-000000000002',  now() - interval '20 days'),
  ('44444444-4444-4444-8444-444444444444', 'active',    'admin_added', NULL,                                   now() - interval '18 days'),
  ('55555555-5555-4555-8555-555555555555', 'active',    'admin_added', NULL,                                   now() - interval '16 days'),
  ('66666666-6666-4666-8666-666666666666', 'suspended', 'admin_added', NULL,                                   now() - interval '14 days'),
  ('77777777-7777-4777-8777-777777777777', 'removed',   'admin_added', NULL,                                   now() - interval '12 days'),
  ('88888888-8888-4888-8888-888888888888', 'removed',   'admin_added', NULL,                                   now() - interval '10 days')
ON CONFLICT (user_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. 权限（三项能力独立授予，验证互不继承）
-- ---------------------------------------------------------------------------
INSERT INTO public.member_permissions (user_id, permission_code, is_active, grant_source, granted_by) VALUES
  -- Owner：三项全有
  ('11111111-1111-4111-8111-111111111111', 'publish_posts',    true, 'owner_setup', NULL),
  ('11111111-1111-4111-8111-111111111111', 'manage_members',   true, 'owner_setup', NULL),
  ('11111111-1111-4111-8111-111111111111', 'moderate_content', true, 'owner_setup', NULL),
  -- Publisher：仅发布
  ('22222222-2222-4222-8222-222222222222', 'publish_posts',    true, 'admin_grant', '11111111-1111-4111-8111-111111111111'),
  -- Manager：仅 manage_members（用于验证不继承 publish_posts/moderate_content）
  ('44444444-4444-4444-8444-444444444444', 'manage_members',   true, 'admin_grant', '11111111-1111-4111-8111-111111111111'),
  -- Moderator：仅 moderate_content
  ('55555555-5555-4555-8555-555555555555', 'moderate_content', true, 'admin_grant', '11111111-1111-4111-8111-111111111111'),
  -- Suspended：保留发布权，用于验证「有权限但非 active 不得写作」
  ('66666666-6666-4666-8666-666666666666', 'publish_posts',    true, 'admin_grant', '11111111-1111-4111-8111-111111111111')
ON CONFLICT (user_id, permission_code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. 一级分类与标签
-- ---------------------------------------------------------------------------
INSERT INTO public.categories (id, name, slug, description) VALUES
  ('c0000000-0000-4000-8000-000000000001', '技术', 'poc-tech',    '合成分类：技术'),
  ('c0000000-0000-4000-8000-000000000002', '生活', 'poc-life',    '合成分类：生活'),
  ('c0000000-0000-4000-8000-000000000003', '社区', 'poc-community','合成分类：社区')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.tags (id, name, slug) VALUES
  ('d0000000-0000-4000-8000-000000000001', '合成标签甲', 'poc-tag-a'),
  ('d0000000-0000-4000-8000-000000000002', '合成标签乙', 'poc-tag-b'),
  ('d0000000-0000-4000-8000-000000000003', 'synthetic',  'poc-tag-c')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6. 文章（覆盖：已发布/草稿/归档/软删除/public 可见性/暂停作者的历史文章）
-- ---------------------------------------------------------------------------
INSERT INTO public.posts
  (id, author_id, title, slug, content_markdown, excerpt, category_id, status, visibility, published_at, created_at, updated_at, deleted_at)
VALUES
  -- 已发布 members（owner）
  ('e0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   '合成文章：成员可见', 'poc-post-members-only',
   E'# 合成文章\n\n这是 POC 合成正文，用于验证 members 可见性。',
   '合成摘要：成员可见', 'c0000000-0000-4000-8000-000000000001',
   'published', 'members', now() - interval '9 days', now() - interval '10 days', now() - interval '9 days', NULL),

  -- 已发布，作者为 suspended（验证其他 active 成员仍可阅读历史）
  ('e0000000-0000-4000-8000-000000000002', '66666666-6666-4666-8666-666666666666',
   '合成文章：暂停作者的已发布文章', 'poc-post-by-suspended',
   E'# 合成文章\n\n作者已暂停，历史文章对其他 active 成员应保持可见。',
   '合成摘要：暂停作者历史文章', 'c0000000-0000-4000-8000-000000000002',
   'published', 'members', now() - interval '6 days', now() - interval '7 days', now() - interval '6 days', NULL),

  -- 草稿（owner 私有）
  ('e0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
   '合成文章：草稿', 'poc-post-draft',
   E'# 草稿\n\n草稿正文，仅作者可见。',
   NULL, NULL, 'draft', 'members', NULL, now() - interval '3 days', now() - interval '3 days', NULL),

  -- 归档
  ('e0000000-0000-4000-8000-000000000004', '22222222-2222-4222-8222-222222222222',
   '合成文章：已归档', 'poc-post-archived',
   E'# 归档\n\n归档正文。',
   NULL, NULL, 'archived', 'members', now() - interval '20 days', now() - interval '21 days', now() - interval '15 days', NULL),

  -- publisher 自己的草稿（验证「作者可编辑自己的文章」正向用例）
  ('e0000000-0000-4000-8000-00000000000a', '22222222-2222-4222-8222-222222222222',
   '合成文章：publisher 自己的草稿', 'poc-post-publisher-draft',
   E'# publisher 草稿\n\n用于验证作者本人可编辑自己的文章。',
   NULL, NULL, 'draft', 'members', NULL, now() - interval '2 days', now() - interval '2 days', NULL),

  -- 软删除（30 天恢复期内）
  ('e0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111',
   '合成文章：软删除', 'poc-post-soft-deleted',
   E'# 软删除\n\n仅作者本人可读，用于验证恢复期读取策略。',
   NULL, NULL, 'published', 'members', now() - interval '4 days', now() - interval '5 days', now() - interval '1 day', now() - interval '1 day')
  -- 注意：**不插入 visibility='public' 的文章**。
  -- 2026-12-07 实测：尝试插入 public 文章被触发器拒绝，报
  --   "Public post publishing is disabled for this community"
  -- 这正是 community_settings.public_posts_enabled=false 的预期行为，
  -- 已作为 C1-01 负向用例（客户端不可写 public）通过。详见 docs/poc/C1-01-execution-pack.md §2。
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.post_tags (post_id, tag_id) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001'),
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002'),
  ('e0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000003')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 7. 评论（顶层 + 一级回复；验证二级回复被约束拒绝）
-- ---------------------------------------------------------------------------
INSERT INTO public.comments (id, post_id, author_id, parent_id, content, created_at, updated_at, deleted_at) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001',
   '33333333-3333-4333-8333-333333333333', NULL, '合成顶层评论', now() - interval '8 days', now() - interval '8 days', NULL),
  ('f0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000001',
   '22222222-2222-4222-8222-222222222222', 'f0000000-0000-4000-8000-000000000001', '合成一级回复', now() - interval '7 days', now() - interval '7 days', NULL),
  ('f0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000001',
   '33333333-3333-4333-8333-333333333333', NULL, '合成软删除评论（本人可恢复）', now() - interval '6 days', now() - interval '2 days', now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 8. 私人收藏（验证仅本人可读、管理员不可越权查询）
-- ---------------------------------------------------------------------------
INSERT INTO public.favorites (user_id, post_id, created_at) VALUES
  ('22222222-2222-4222-8222-222222222222', 'e0000000-0000-4000-8000-000000000001', now() - interval '5 days'),
  ('33333333-3333-4333-8333-333333333333', 'e0000000-0000-4000-8000-000000000001', now() - interval '4 days')
ON CONFLICT DO NOTHING;

COMMIT;

-- =============================================================================
-- 执行后自检（期望结果见 docs/poc/C1-01-execution-pack.md §3）
-- =============================================================================
-- SELECT status, count(*) FROM public.community_memberships GROUP BY 1 ORDER BY 1;  -- active 5 / removed 2 / suspended 1
-- SELECT permission_code, count(*) FROM public.member_permissions WHERE is_active GROUP BY 1 ORDER BY 1;
-- SELECT status, visibility, count(*) FROM public.posts GROUP BY 1,2 ORDER BY 1,2;
