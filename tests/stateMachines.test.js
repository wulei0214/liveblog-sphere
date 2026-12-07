import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveInvitationStatus,
  canTransitionInvitation,
  invitationStatusLabel,
  memberDisplayCapabilities,
  canViewDirectoryEntry,
  membershipStatusLabel,
  joinMethodLabel,
  derivePermissionBooleans,
  canComposePost,
  canManageCommunity,
  canModerateContent,
  permissionCodeLabel,
} from '../src/domain/stateMachines.ts';
import { MembershipStatus } from '../src/domain/identity.ts';

/**
 * INV-01 / MEMBER-01 / PERM-01 状态机纯函数测试
 * 边界原则：只验证展示状态与可预测转换；不模拟并发消费与服务端封锁。
 */

const FUTURE = new Date('2030-01-01T00:00:00.000Z');
const PAST = new Date('2026-01-01T00:00:00.000Z');
const NOW = new Date('2026-06-15T00:00:00.000Z');

/* ---------------- INV-01 ---------------- */

test('邀请状态推导：四个状态按互斥优先级取值', () => {
  const base = { claimedAt: null, revokedAt: null, expiredAt: null, expiresAt: FUTURE.toISOString() };
  assert.equal(deriveInvitationStatus(base, NOW), 'pending');
  assert.equal(deriveInvitationStatus({ ...base, claimedAt: NOW.toISOString() }, NOW), 'claimed');
  assert.equal(deriveInvitationStatus({ ...base, revokedAt: NOW.toISOString() }, NOW), 'revoked');
  assert.equal(deriveInvitationStatus({ ...base, expiredAt: NOW.toISOString() }, NOW), 'expired');
  // pending 但过期时间已过 → 派生 expired（worker 未写入标记时也正确）
  assert.equal(deriveInvitationStatus({ ...base, expiresAt: PAST.toISOString() }, NOW), 'expired');
});

test('邀请状态推导：终态优先于 claimed（撤销/过期标记压过领取时间）', () => {
  const base = { claimedAt: NOW.toISOString(), revokedAt: null, expiredAt: null, expiresAt: FUTURE.toISOString() };
  assert.equal(deriveInvitationStatus({ ...base, revokedAt: NOW.toISOString() }, NOW), 'revoked');
  assert.equal(deriveInvitationStatus({ ...base, expiredAt: NOW.toISOString() }, NOW), 'expired');
});

test('邀请状态转换表：pending 可达三终态，终态不可再转换', () => {
  assert.equal(canTransitionInvitation('pending', 'claimed'), true);
  assert.equal(canTransitionInvitation('pending', 'revoked'), true);
  assert.equal(canTransitionInvitation('pending', 'expired'), true);
  assert.equal(canTransitionInvitation('pending', 'pending'), false);
  assert.equal(canTransitionInvitation('claimed', 'revoked'), false);
  assert.equal(canTransitionInvitation('claimed', 'expired'), false);
  assert.equal(canTransitionInvitation('revoked', 'pending'), false);
  assert.equal(canTransitionInvitation('expired', 'claimed'), false);
  assert.equal(canTransitionInvitation('revoked', 'claimed'), false);
});

test('邀请状态中文文案齐全', () => {
  assert.deepEqual(Object.keys(invitationStatusLabel).sort(), ['claimed', 'expired', 'pending', 'revoked']);
});

/* ---------------- MEMBER-01 ---------------- */

test('成员展示能力：active 全开', () => {
  const caps = memberDisplayCapabilities(MembershipStatus.ACTIVE);
  assert.deepEqual(caps, {
    canBrowseDirectory: true,
    canUpdateOwnProfile: true,
    canCompose: true,
    canReadMembersArea: true,
  });
});

test('成员展示能力：suspended 只保留本人资料更新（§4.12）', () => {
  const caps = memberDisplayCapabilities(MembershipStatus.SUSPENDED);
  assert.equal(caps.canUpdateOwnProfile, true);
  assert.equal(caps.canBrowseDirectory, false);
  assert.equal(caps.canCompose, false);
  assert.equal(caps.canReadMembersArea, false);
});

test('成员展示能力：removed 全关；未知状态 fail-closed', () => {
  const removed = memberDisplayCapabilities(MembershipStatus.REMOVED);
  assert.deepEqual(Object.values(removed), [false, false, false, false]);
  // @ts-expect-error 故意传入未知状态验证 fail-closed
  const unknown = memberDisplayCapabilities('mystery');
  assert.deepEqual(Object.values(unknown), [false, false, false, false]);
});

test('目录可见性：仅 active 观察者 + 目标投影可见', () => {
  assert.equal(canViewDirectoryEntry(MembershipStatus.ACTIVE, true), true);
  assert.equal(canViewDirectoryEntry(MembershipStatus.ACTIVE, false), false);
  assert.equal(canViewDirectoryEntry(MembershipStatus.SUSPENDED, true), false);
  assert.equal(canViewDirectoryEntry(MembershipStatus.REMOVED, true), false);
});

test('成员/加入方式中文文案齐全', () => {
  assert.deepEqual(Object.keys(membershipStatusLabel).sort(), ['active', 'removed', 'suspended']);
  assert.deepEqual(Object.keys(joinMethodLabel).sort(), ['admin_added', 'invitation', 'self_registration']);
});

/* ---------------- PERM-01 ---------------- */

const perm = (code, overrides = {}) => ({
  userId: 'user-a',
  permissionCode: code,
  isActive: true,
  grantedBy: 'system',
  grantedAt: PAST.toISOString(),
  grantSource: 'admin_grant',
  revokedBy: null,
  revokedAt: null,
  revokeReason: null,
  ...overrides,
});

test('权限推导：三项能力独立判定', () => {
  const booleans = derivePermissionBooleans(
    [perm('publish_posts'), perm('manage_members')],
    NOW
  );
  assert.deepEqual(booleans, {
    canPublishPosts: true,
    canManageMembers: true,
    canModerateContent: false,
  });
});

test('权限推导：isActive=false 或 revokedAt 已到不生效', () => {
  const booleans = derivePermissionBooleans(
    [
      perm('publish_posts', { isActive: false }),
      perm('manage_members', { revokedAt: PAST.toISOString() }),
    ],
    NOW
  );
  assert.deepEqual(booleans, {
    canPublishPosts: false,
    canManageMembers: false,
    canModerateContent: false,
  });
});

test('权限推导：空集合全 false', () => {
  assert.deepEqual(derivePermissionBooleans([], NOW), {
    canPublishPosts: false,
    canManageMembers: false,
    canModerateContent: false,
  });
});

test('组合判定：active + publish_posts 才能写作', () => {
  assert.equal(canComposePost(MembershipStatus.ACTIVE, [perm('publish_posts')]), true);
  // suspended：即使有发布权限也不能写作
  assert.equal(canComposePost(MembershipStatus.SUSPENDED, [perm('publish_posts')]), false);
  // active：无发布权限不能写作
  assert.equal(canComposePost(MembershipStatus.ACTIVE, []), false);
});

test('组合判定：manage_members 不继承其他能力（§4.5 权限不继承）', () => {
  const perms = [perm('manage_members')];
  assert.equal(canManageCommunity(MembershipStatus.ACTIVE, perms), true);
  assert.equal(canComposePost(MembershipStatus.ACTIVE, perms), false);
  assert.equal(canModerateContent(MembershipStatus.ACTIVE, perms), false);
});

test('组合判定：moderate_content 独立生效；suspended 管理员失去管理入口', () => {
  const perms = [perm('moderate_content')];
  assert.equal(canModerateContent(MembershipStatus.ACTIVE, perms), true);
  assert.equal(canManageCommunity(MembershipStatus.SUSPENDED, [perm('manage_members')]), false);
  assert.equal(canModerateContent(MembershipStatus.REMOVED, perms), false);
});

test('权限代码中文文案齐全', () => {
  assert.deepEqual(Object.keys(permissionCodeLabel).sort(), ['manage_members', 'moderate_content', 'publish_posts']);
});
