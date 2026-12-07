/**
 * 身份领域模型（CORE-01）
 *
 * 依据：docs/DATABASE-DESIGN.md §4（V1.1 目标模型）与 docs/DECISION-BASELINE-V1.1.md。
 * 这是唯一领域定义；DTO 与数据库 Row 分离（Row 映射见 src/domain/localRowMappers.js）。
 *
 * 边界：
 * - profiles.id 是稳定业务主体，独立于 Auth UUID；auth_user_id 可空。
 * - 手机号/邮箱、密码、OTP、会话 token 不进入领域 Profile；认证凭据由 Auth provider 管理。
 * - 旧 role 单字段由 Membership.status + MemberPermission 取代，本文件不定义 role。
 */

/** 成员状态（community_memberships.status） */
export const MembershipStatus = Object.freeze({
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  REMOVED: 'removed',
} as const);
export type MembershipStatusValue = (typeof MembershipStatus)[keyof typeof MembershipStatus];

/** 加入方式（community_memberships.join_method） */
export const JoinMethod = Object.freeze({
  INVITATION: 'invitation',
  SELF_REGISTRATION: 'self_registration',
  ADMIN_ADDED: 'admin_added',
} as const);export type JoinMethodValue = (typeof JoinMethod)[keyof typeof JoinMethod];

/** 权限代码（member_permissions.permission_code） */
export const PermissionCode = Object.freeze({
  PUBLISH_POSTS: 'publish_posts',
  MANAGE_MEMBERS: 'manage_members',
  MODERATE_CONTENT: 'moderate_content',
} as const);export type PermissionCodeValue = (typeof PermissionCode)[keyof typeof PermissionCode];

/** 权限授予来源（member_permissions.grant_source） */
export const GrantSource = Object.freeze({
  INVITE_DEFAULT: 'invite_default',
  ADMIN_GRANT: 'admin_grant',
  QUALIFICATION: 'qualification',
  OWNER_SETUP: 'owner_setup',
  SYSTEM: 'system',
} as const);export type GrantSourceValue = (typeof GrantSource)[keyof typeof GrantSource];

/** 邀请状态（由 token/时间字段推导的领域状态，见 INV-01） */
export const InvitationStatus = Object.freeze({
  PENDING: 'pending',
  CLAIMED: 'claimed',
  REVOKED: 'revoked',
  EXPIRED: 'expired',
} as const);export type InvitationStatusValue = (typeof InvitationStatus)[keyof typeof InvitationStatus];

/** 邀请绑定方式；首期固定 verified_primary_contact */
export const BindingMode = Object.freeze({
  VERIFIED_PRIMARY_CONTACT: 'verified_primary_contact',
} as const);export type BindingModeValue = (typeof BindingMode)[keyof typeof BindingMode];

/**
 * 稳定业务主体（对应 profiles）。
 * 认证联系信息（邮箱/手机号）不在此模型中。
 */
export interface Profile {
  /** 稳定业务主体 ID，独立生成，不引用 Auth UUID */
  id: string;
  /** 当前认证身份映射；可空（Auth 删除后 SET NULL，等待受信任重绑） */
  authUserId: string | null;
  /** 必填；大小写不敏感唯一 */
  username: string;
  /** 展示昵称；注销 tombstone 时为「已注销成员」 */
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  /** 内部目录可见投影；仅受信任事务更新，客户端不读写 */
  directoryVisible: boolean;
  /** 注销 tombstone 标记；true 时 anonymizedAt 必须非空 */
  isAnonymized: boolean;
  anonymizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 当前成员状态记录；每主体最多一条，历史变化写事件 */
export interface Membership {
  userId: string;
  status: MembershipStatusValue;
  joinMethod: JoinMethodValue;
  /** 邀请加入时必填且唯一；其他加入方式必须为空 */
  invitationId: string | null;
  joinedAt: string;
  updatedAt: string;
}

/** 独立授予的能力行 */
export interface MemberPermission {
  userId: string;
  permissionCode: PermissionCodeValue;
  isActive: boolean;
  grantedBy: string | null;
  grantedAt: string;
  grantSource: GrantSourceValue;
  revokedBy: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

/**
 * 邀请领域表示。
 * tokenHash 为 SHA-256 摘要；明文 token 与联系方式 HMAC 仅在服务端，不进入客户端领域模型。
 */
export interface Invitation {
  id: string;
  tokenHash: string;
  createdBy: string;
  bindingMode: BindingModeValue;
  /** 首期固定 'email'；仅 pending 非空 */
  boundContactType: 'email' | null;
  /** 规范化已验证主联系方式的 HMAC 摘要；终态必须为空 */
  boundContactHash: string | null;
  expiresAt: string;
  claimedBy: string | null;
  claimedAt: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
  expiredAt: string | null;
  note: string | null;
  createdAt: string;
}
