/**
 * 文章卡片（Apple 风格）
 *
 * 数据来自 /api/posts 的 ApiPostSummary（snake_case 字段）。
 * 极简：封面 + 分类 + 标题 + 摘要 + 作者/时间。
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import type { ApiPostSummary } from '@/lib/api';

interface PostCardProps {
  post: ApiPostSummary;
  index: number;
}

/** 无封面占位：标题首字 + 中性灰底（苹果常用手法） */
const CoverFallback: React.FC<{ title: string }> = ({ title }) => (
  <div className="flex h-full w-full items-center justify-center bg-secondary">
    <span className="select-none text-5xl font-semibold text-foreground/8">
      {title.trim().slice(0, 1) || '文'}
    </span>
  </div>
);

const PostCard: React.FC<PostCardProps> = ({ post, index }) => {
  const createdAt = new Date(post.published_at ?? post.created_at);
  const author = post.author_display_name || post.author_username;
  const isDraft = post.status !== 'published';

  return (
    <article
      className="card-apple group flex h-full flex-col overflow-hidden"
      data-card-index={index}
    >
      <Link to={`/post/${post.id}`} className="block aspect-[16/10] overflow-hidden bg-secondary">
        {post.cover_image_path ? (
          <img
            src={post.cover_image_path}
            alt={post.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <CoverFallback title={post.title} />
        )}
      </Link>

      <div className="flex flex-1 flex-col p-6">
        <div className="mb-3 flex items-center gap-2 text-xs">
          {post.category_name && (
            <span className="font-medium text-primary">{post.category_name}</span>
          )}
          {isDraft && (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-muted-foreground">
              {post.status === 'draft' ? '草稿' : '已归档'}
            </span>
          )}
        </div>

        <h3 className="mb-2.5 line-clamp-2 text-[1.1875rem] font-semibold leading-snug tracking-tight">
          <Link to={`/post/${post.id}`} className="transition hover:text-primary">
            {post.title}
          </Link>
        </h3>

        <p className="line-clamp-2 flex-1 text-[15px] leading-relaxed text-muted-foreground">
          {post.excerpt || '暂无摘要'}
        </p>

        <div className="mt-5 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground/70">{author}</span>
          <span className="opacity-40">·</span>
          <time dateTime={createdAt.toISOString()}>
            {formatDistanceToNow(createdAt, { addSuffix: true, locale: zhCN })}
          </time>
        </div>
      </div>
    </article>
  );
};

export default PostCard;