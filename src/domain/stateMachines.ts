/**
 * 领域状态机纯函数（INV-01 / MEMBER-01 / PERM-01）
 *
 * 依据：docs/IMPLEMENTATION-BACKLOG.md §2 三项任务的验收边界——
 * - INV-01：邀请状态 pending/claimed/revoked/expired 的可预测状态转换；
 *   不做客户端安全凭证，不模拟并发消费安全；
 * - MEMBER-01：成员 active/suspended/removed 与 join_method 的应用展示状态；
 *   不声称暂停/移除已封锁服务端访问；
 * - PERM-01：publish_posts/manage_members/moderate_content 的应用层纯函数判定；
 *   真实授权依赖数据库 RLS/GRANT/可信端。
 *
 * 全部为纯函数：输入领域状态，输出展示状态/布尔判定，无副作用、无存储访问。
 * UI 层应使用本文件的输出决定界面呈现；安全授权永远是服务端职责。
 */

import {
  MembershipStatus,
  PermissionCode,
  InvitationStatus,
  type Membership,
  type Invitation,
  type MemberPermission,
} from './identity.ts';

/* ------------------------------------------------------------------ */
/* INV-01 邀请状态机 */
/* ------------------------------------------------------------------ */

/**
 * 从邀请的原始字段推导当前领域状态。
 *
 * 优先级（互斥终态，依据 DATABASE-DESIGN §4.3）：
 * revoked / expired 标记 > claimed > 过期时间已到（派生 expired）> pending。
 * pending 且 expiresAt 已过即派生为 expired——即使 worker 尚未写入 expired_at。
 */
export const deriveInvitationStatus = (
  invitation: Pick<Invitation, 'claimedAt' | 'revokedAt' | 'expiredAt' | 'expiresAt'>,
  now: Date = new Date()
): (typeof InvitationStatus)[keyof typeof InvitationStatus] => {
  if (invitation.revokedAt !== null) return InvitationStatus.REVOKED;
  if (invitation.expiredAt !== null) return InvitationStatus.EXPIRED;
  if (invitation.claimedAt !== null) return InvitationStatus.CLAIMED;
  if (new Date(invitation.expiresAt).getTime() <= now.getTime()) return InvitationStatus.EXPIRED;
  return InvitationStatus.PENDING;
};

/**
 * 状态转换合法性表：from → 允许的 to 集合。
 * - pending：可到 claimed / revoked / expired（三个终态）；
 * - 三个终态不可再转换（claimed 不可撤销；revoked/expired 不可领取）。
 */
const INVITATION_TRANSITIONS: Record<string, readonly string[]> = Object.freeze({
  pending: ['claimed', 'revoked', 'expired'],
  claimed: [],
  revoked: [],
  expired: [],
});

/** 判断 from → to 是否为合法状态转换 */
export const canTransitionInvitation = (
  from: (typeof InvitationStatus)[keyof typeof InvitationStatus],
  to: (typeof InvitationStatus)[keyof typeof InvitationStatus]
): boolean => {
  return INVITATION_TRANSITIONS[from]?.includes(to) ?? false;
};

/** 邀请状态的中文展示文案（UI 用） */
export const invitationStatusLabel: Record<string, string> = Object.freeze({
  pending: '待领取',
  claimed: '已领取',
  revoked: '已撤销',
  expired: '已过期',
});

/* ------------------------------------------------------------------ */
/* MEMBER-01 成员状态 */
/* ------------------------------------------------------------------ */

/**
 * 成员状态 → 应用展示能力集合。
 * 依据 DATABASE-DESIGN §4.12（ADR-P07/P09）：
 * - active：完整成员能力（浏览目录、读写资料、写作——写作另受 publish_posts 约束）；
 * - suspended：仍可读取并更新自己的资料，但不能浏览其他成员目录；
 * - removed：失去成员区访问，不能更新资料。
 * 这是界面呈现逻辑，不构成、也不代表服务端访问封锁。
 */
export type MemberDisplayCapabilities = {
  /** 是否可浏览成员目录 */
  canBrowseDirectory: boolean;
  /** 是否可更新本人资料 */
  canUpdateOwnProfile: boolean;
  /** 是否可进入写作界面（真正发布还须 publish_posts 判定） */
  canCompose: boolean;
  /** 是否可阅读成员区内容 */
  canReadMembersArea: boolean;
};

export const memberDisplayCapabilities = (status: Membership['status']): MemberDisplayCapabilities => {
  switch (status) {
    case MembershipStatus.ACTIVE:
      return {
        canBrowseDirectory: true,
        canUpdateOwnProfile: true,
        canCompose: true,
        canReadMembersArea: true,
      };
    case MembershipStatus.SUSPENDED:
      // 暂停成员仍可读取并更新自己的资料，但不能浏览其他成员目录
      return {
        canBrowseDirectory: false,
        canUpdateOwnProfile: true,
        canCompose: false,
        canReadMembersArea: false,
      };
    case MembershipStatus.REMOVED:
      return {
        canBrowseDirectory: false,
        canUpdateOwnProfile: false,
        canCompose: false,
        canReadMembersArea: false,
      };
    default:
      // 未知状态按最严格处理（fail-closed 的展示策略）
      return {
        canBrowseDirectory: false,
        canUpdateOwnProfile: false,
        canCompose: false,
        canReadMembersArea: false,
      };
  }
};

/**
 * 判断观察者能否查看目标成员的目录卡片。
 * 依据 §4.12：active members 之间可查看公开资料字段白名单；
 * suspended 成员不能浏览其他成员目录；removed 成员无成员区访问。
 * directoryVisible 是内部投影的模拟入参（真实环境由 RLS 决定，客户端不读写）。
 */
export const canViewDirectoryEntry = (
  observerStatus: Membership['status'],
  targetDirectoryVisible: boolean
): boolean => {
  return observerStatus === MembershipStatus.ACTIVE && targetDirectoryVisible;
};

/** 成员状态的中文展示文案（UI 用） */
export const membershipStatusLabel: Record<string, string> = Object.freeze({
  active: '在册成员',
  suspended: '已暂停',
  removed: '已移除',
});

/** 加入方式的中文展示文案（UI 用） */
export const joinMethodLabel: Record<string, string> = Object.freeze({
  invitation: '邀请加入',
  self_registration: '自行注册',
  admin_added: '管理员添加',
});

/* ------------------------------------------------------------------ */
/* PERM-01 权限展示判定 */
/* ------------------------------------------------------------------ */

/**
 * 从权限行集合推导应用层能力布尔集。
 * 只统计 isActive 的授权；三项能力独立，互相不继承（DATABASE-DESIGN §4.5：
 * manage_members 不自动赋予 publish_posts 或 moderate_content）。
 */
export type PermissionDisplayBooleans = {
  canPublishPosts: boolean;
  canManageMembers: boolean;
  canModerateContent: boolean;
};

export const derivePermissionBooleans = (
  permissions: readonly MemberPermission[],
  now: Date = new Date()
): PermissionDisplayBooleans => {
  const isActiveNow = (p: MemberPermission): boolean => {
    if (!p.isActive) return false;
    // 防御式：撤销字段齐全时校验撤销时间不得在未来（本地数据损坏时视为未撤销）
    if (p.revokedAt !== null && new Date(p.revokedAt).getTime() <= now.getTime()) return false;
    return true;
  };
  const has = (code: MemberPermission['permissionCode']) =>
    permissions.some((p) => p.permissionCode === code && isActiveNow(p));

  return {
    canPublishPosts: has(PermissionCode.PUBLISH_POSTS),
    canManageMembers: has(PermissionCode.MANAGE_MEMBERS),
    canModerateContent: has(PermissionCode.MODERATE_CONTENT),
  };
};

/**
 * 写作入口的综合判定：成员状态 + 权限展示布尔缺一不可。
 * ——memberDisplayCapabilities().canCompose && derivePermissionBooleans().canPublishPosts
 * 的组合封装，供 UI 一处调用；不构成生产授权。
 */
export const canComposePost = (
  status: Membership['status'],
  permissions: readonly MemberPermission[]
): boolean => {
  return memberDisplayCapabilities(status).canCompose && derivePermissionBooleans(permissions).canPublishPosts;
};

/**
 * 管理入口的综合判定：manage_members 允许管理邀请、成员状态和发布权限，
 * 不自动代表可以查看私人收藏或管理他人文章（§4.5）。
 */
export const canManageCommunity = (
  status: Membership['status'],
  permissions: readonly MemberPermission[]
): boolean => {
  return memberDisplayCapabilities(status).canReadMembersArea && derivePermissionBooleans(permissions).canManageMembers;
};

/**
 * 内容治理入口的综合判定：moderate_content 独立于前两项能力。
 */
export const canModerateContent = (
  status: Membership['status'],
  permissions: readonly MemberPermission[]
): boolean => {
  return memberDisplayCapabilities(status).canReadMembersArea && derivePermissionBooleans(permissions).canModerateContent;
};

/** 权限代码的中文展示文案（UI 用） */
export const permissionCodeLabel: Record<string, string> = Object.freeze({
  publish_posts: '发布文章',
  manage_members: '管理成员',
  moderate_content: '内容治理',
});
