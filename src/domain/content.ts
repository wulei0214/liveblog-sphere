/**
 * 内容领域模型（CORE-01）
 *
 * 依据：docs/DATABASE-DESIGN.md §4.6-4.10（V1.1 目标模型）。
 * 与旧模型（src/models/Post.ts）的关键差异：
 * - 作者由 authorId 单列表达，不嵌套作者对象；
 * - 正文唯一事实源是 contentMarkdown；
 * - 状态只有 draft/published/archived，不支持 scheduled；
 * - tags/likes/comments/following 不嵌套在文章 JSON 中；
 * - 新增 slug/visibility/publishedAt/deletedAt 表达可见性与软删除。
 */

/** 文章状态；首期不做 scheduled */
export const PostStatus = Object.freeze({
  DRAFT: 'draft',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
} as const);export type PostStatusValue = (typeof PostStatus)[keyof typeof PostStatus];

/** 文章可见性；默认 members，public 需经 ADR 开启 */
export const PostVisibility = Object.freeze({
  MEMBERS: 'members',
  PUBLIC: 'public',
} as const);export type PostVisibilityValue = (typeof PostVisibility)[keyof typeof PostVisibility];

/** 评论删除表示 */
export const CommentDeletion = Object.freeze({
  ACTIVE: 'active',
  SOFT_DELETED: 'soft_deleted',
} as const);export type CommentDeletionValue = (typeof CommentDeletion)[keyof typeof CommentDeletion];

/** 文章（对应 posts） */
export interface Post {
  id: string;
  /** 必填；FK profiles.id，稳定业务主体 */
  authorId: string;
  title: string;
  /** 必填；未软删除文章全局唯一 */
  slug: string;
  /** 正文唯一事实源 */
  contentMarkdown: string;
  /** 可空派生摘要，不作第二份正文真源 */
  excerpt: string | null;
  categoryId: string | null;
  /** 只存对象路径，不依赖永久公开 URL */
  coverImagePath: string | null;
  status: PostStatusValue;
  visibility: PostVisibilityValue;
  /** 草稿可空；发布时写入 */
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 普通软删除 30 天恢复期 */
  deletedAt: string | null;
}

/** 评论（对应 comments；独立表，不嵌套在文章里） */
export interface Comment {
  id: string;
  postId: string;
  authorId: string;
  /** 一级回复；通过 (parent_id, post_id) 约束回复属于同一文章 */
  parentId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** 私人收藏（对应 favorites；复合主键 user_id+post_id） */
export interface Favorite {
  userId: string;
  postId: string;
  createdAt: string;
}

/** 标签（对应 tags；slug 唯一） */
export interface Tag {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

/** 文章-标签关联（对应 post_tags；复合主键防重复绑定） */
export interface PostTagLink {
  postId: string;
  tagId: string;
}

/** 一级分类（对应 categories；首期无 parent_id） */
export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}
