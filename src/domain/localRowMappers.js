/**
 * 本地遗留存储 Row → CORE-01 领域模型映射器
 *
 * CORE-01 的 DTO/Row 分离交付：旧 localStorage 里的 users/posts JSON 是遗留 Row，
 * 本文件把它们映射为 src/domain 的领域类型，并落实 V1.1 废弃字段的映射规则
 * （依据 docs/DATABASE-DESIGN.md §9 迁移映射 :327-344）。
 *
 * 映射规则（废弃字段的去向，与迁移映射表逐条对应）：
 * - password / lastLogin / email / phone：不映射（认证凭据由 Auth provider 管理）
 * - role：不映射为字段；演示映射只推导应用层展示状态，不构成生产能力
 * - following[] / followers[]：不映射（首期不做关注）
 * - birthDate：不映射（目标模型无对应列）
 * - Post.author 嵌套对象 → authorId 单列
 * - Post.status 'scheduled' → 'draft'（保留 scheduledAt 供人工备份核对，不自动转 published）
 * - tags[] / likes[] / comments[]：不映射进文章（拆关联表/独立表）
 * - content → contentMarkdown；image → coverImagePath（仅示意路径语义，URL 由后续迁移确认）
 *
 * 本映射器只做数据形状转换，不承担权限判断，不宣称安全属性。
 */

'use strict';

const POST_STATUSES = ['draft', 'published', 'archived'];
const MEMBER_STATUSES = ['active', 'suspended', 'removed'];
const VISIBILITIES = ['members', 'public'];

const slugify = (title, fallbackId) => {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return base ? `${base}-${fallbackId}` : `post-${fallbackId}`;
};

const isoOrNull = (value) => {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/**
 * 遗留 users Row → 领域 Profile 草稿。
 * @returns {{profile: object, droppedFields: string[]}} profile 与被丢弃字段的清单
 */
export const mapLegacyUserToProfile = (row) => {
  if (!row || typeof row !== 'object') {
    throw new TypeError('mapLegacyUserToProfile: row 必须是对象');
  }
  if (!row.id || typeof row.id !== 'string') {
    throw new TypeError('mapLegacyUserToProfile: row.id 必须是非空字符串');
  }

  const droppedFields = [];
  for (const key of ['password', 'role', 'lastLogin', 'email', 'phone', 'birthDate', 'following', 'followers']) {
    if (row[key] !== undefined) droppedFields.push(key);
  }

  const username = typeof row.username === 'string' && row.username.trim() ? row.username.trim() : `user-${row.id}`;

  return {
    profile: {
      // 演示环境的本地 ID 原样保留为稳定业务主体；真实迁移须换发独立 UUID（见迁移映射表）
      id: row.id,
      authUserId: null,
      username,
      displayName: username,
      avatarUrl: row.avatar ?? null,
      bio: row.bio ?? null,
      directoryVisible: false,
      isAnonymized: false,
      anonymizedAt: null,
      createdAt: isoOrNull(row.createdAt) ?? new Date(0).toISOString(),
      updatedAt: isoOrNull(row.createdAt) ?? new Date(0).toISOString(),
    },
    droppedFields,
  };
};

/**
 * 遗留 users Row → 领域 Membership 草稿。
 * 旧模型没有成员概念，演示映射把所有存量用户视为 active、invitation 加入。
 */
export const mapLegacyUserToMembership = (row, { now = new Date() } = {}) => {
  if (!row || typeof row !== 'object' || !row.id) {
    throw new TypeError('mapLegacyUserToMembership: row 必须是带 id 的对象');
  }
  const joinedAt = isoOrNull(row.createdAt) ?? now.toISOString();
  return {
    membership: {
      userId: row.id,
      status: 'active',
      joinMethod: 'invitation',
      invitationId: null,
      joinedAt,
      updatedAt: joinedAt,
    },
    droppedFields: [],
  };
};

/**
 * 遗留 posts Row → 领域 Post。
 * scheduled 降级为 draft（不自动转 published，符合迁移映射「旧定时文章先备份列出」）。
 * @returns {{post: object, droppedFields: string[], degradedStatus: boolean}}
 */
export const mapLegacyPostRowToPost = (row, { now = new Date() } = {}) => {
  if (!row || typeof row !== 'object') {
    throw new TypeError('mapLegacyPostRowToPost: row 必须是对象');
  }
  if (!row.id || typeof row.id !== 'string') {
    throw new TypeError('mapLegacyPostRowToPost: row.id 必须是非空字符串');
  }

  const droppedFields = [];
  for (const key of ['tags', 'likes', 'comments', 'readTime', 'views', 'scheduledAt']) {
    if (row[key] !== undefined) droppedFields.push(key);
  }

  // 嵌套 author 对象 → authorId；缺失时映射失败而不是猜测归属
  const authorId = row.author && typeof row.author === 'object' ? row.author.id : row.authorId;
  if (!authorId || typeof authorId !== 'string') {
    throw new TypeError(`mapLegacyPostRowToPost: 文章 ${row.id} 缺少可用的作者标识（author.id/authorId）`);
  }

  const legacyStatus = row.status;
  const degradedStatus = legacyStatus === 'scheduled';
  let status = POST_STATUSES.includes(legacyStatus) ? legacyStatus : 'draft';
  if (degradedStatus) {
    status = 'draft';
    droppedFields.push('status:scheduled→draft');
  }

  const createdAt = isoOrNull(row.createdAt) ?? now.toISOString();
  const updatedAt = isoOrNull(row.updatedAt) ?? createdAt;
  const publishedAt = status === 'published' ? updatedAt : null;

  return {
    post: {
      id: row.id,
      authorId,
      title: typeof row.title === 'string' && row.title.trim() ? row.title.trim() : `未命名文章 ${row.id}`,
      slug: slugify(row.title, row.id),
      contentMarkdown: typeof row.content === 'string' ? row.content : '',
      excerpt: row.excerpt ?? null,
      categoryId: row.categoryId ?? null,
      coverImagePath: row.image ?? null,
      status,
      visibility: VISIBILITIES.includes(row.visibility) ? row.visibility : 'members',
      publishedAt,
      createdAt,
      updatedAt,
      deletedAt: null,
    },
    droppedFields,
    degradedStatus,
  };
};

/**
 * 遗留 posts Row 内嵌评论 → 领域 Comment 列表（独立表形态）。
 * @returns {{comments: object[], droppedFields: string[]}}
 */
export const mapLegacyPostRowToComments = (row) => {
  if (!row || typeof row !== 'object') {
    throw new TypeError('mapLegacyPostRowToComments: row 必须是对象');
  }
  const droppedFields = [];
  const embedded = Array.isArray(row.comments) ? row.comments : [];
  if (row.comments !== undefined && !Array.isArray(row.comments)) {
    droppedFields.push('comments:非数组，已忽略');
  }

  // 递归展平一级回复树，统一映射为独立评论行
  const comments = [];
  const visit = (nodes) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || !node.id) continue;
      const authorId = node.author && typeof node.author === 'object' ? node.author.id : node.authorId;
      if (!authorId || typeof authorId !== 'string') continue;
      const createdAt = isoOrNull(node.createdAt) ?? new Date(0).toISOString();
      comments.push({
        id: String(node.id),
        postId: row.id,
        authorId,
        parentId: node.parentId != null ? String(node.parentId) : null,
        content: typeof node.content === 'string' ? node.content : '',
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
      });
      if (Array.isArray(node.replies)) visit(node.replies);
    }
  };
  visit(embedded);

  return { comments, droppedFields };
};

/**
 * 遗留文章点赞数组 → 领域 Favorite 列表。
 * 注意：V1.1 首期不做点赞、不做迁移；本映射仅供迁移预览/冲突报告使用，
 * 不得直接写入 favorites 表。
 */
export const mapLegacyLikesToFavoritePreviews = (row) => {
  if (!row || typeof row !== 'object' || !row.id) {
    throw new TypeError('mapLegacyLikesToFavoritePreviews: row 必须是带 id 的对象');
  }
  const likes = Array.isArray(row.likes) ? row.likes : [];
  return likes
    .filter((userId) => typeof userId === 'string' && userId)
    .map((userId) => ({
      userId,
      postId: row.id,
      createdAt: isoOrNull(row.createdAt) ?? new Date(0).toISOString(),
    }));
};

/**
 * 推导遗留 users Row 的应用层展示状态（不构成生产授权）。
 * role 是被废弃字段；本函数只服务于演示界面过渡期。
 */
export const deriveLegacyDisplayRole = (row) => {
  if (!row || typeof row !== 'object') return null;
  return row.role === 'admin' ? 'admin' : row.role === 'editor' ? 'editor' : 'member';
};
