
/**
 * 文章卡片（视觉层重写）
 *
 * 设计目标：降低信息噪音、突出标题与摘要，元信息压缩为一行。
 * 保留原有 props 契约（post / index），首页、个人页、标签页无需改动调用方。
 */
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, BookmarkCheck, Pencil } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { getCategoryById, getTagById } from '../lib/data';
import type { Post } from '../repositories/postRepository';
import { useAuth } from '../contexts/AuthContext';
import { toast } from 'sonner';
import { getFavoritePostIds, toggleFavoritePost } from '../lib/favorites.js';

interface PostCardProps {
  post: Post;
  index: number;
}

/** 无封面时的占位：取标题首字生成柔和渐变块，避免大片空白 */
const CoverFallback: React.FC<{ title: string }> = ({ title }) => (
  <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-br from-accent via-secondary to-muted">
    <span className="select-none text-4xl font-semibold text-primary/25">
      {title.trim().slice(0, 1) || '文'}
    </span>
  </div>
);

const PostCard: React.FC<PostCardProps> = ({ post, index }) => {
  const category = post.categoryId ? getCategoryById(post.categoryId) : null;
  const { user, isAdminUser } = useAuth();
  const navigate = useNavigate();
  const [isFavorite, setIsFavorite] = useState(false);

  useEffect(() => {
    setIsFavorite(user?.id ? getFavoritePostIds(user.id).includes(post.id) : false);
  }, [user?.id, post.id]);

  const handleToggleFavorite = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!user) {
      toast.error('请先登录后再收藏');
      navigate('/login');
      return;
    }
    const next = toggleFavoritePost(user.id, post.id);
    if (next === null) {
      toast.error('收藏操作失败');
      return;
    }
    setIsFavorite(next);
    toast.success(next ? '已加入收藏' : '已取消收藏');
  };

  const tags = post.tags?.length
    ? post.tags.slice(0, 2).map((tagId) => getTagById(tagId)).filter(Boolean)
    : [];

  const createdAt = post.createdAt instanceof Date ? post.createdAt : new Date(post.createdAt);
  const authorName = post.author?.username || '匿名';
  const initial = authorName.trim().slice(0, 1).toUpperCase();

  return (
    <article
      className="card-hover group relative flex h-full flex-col overflow-hidden rounded-xl border border-border/70 bg-card"
      data-card-index={index}
    >
      {/* 封面 */}
      <Link to={`/post/${post.id}`} className="block aspect-[16/9] overflow-hidden bg-muted">
        {post.image ? (
          <img
            src={post.image}
            alt={post.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <CoverFallback title={post.title} />
        )}
      </Link>

      <div className="flex flex-1 flex-col p-5">
        {/* 分类 */}
        {category && (
          <Link
            to={`/category/${category.slug}`}
            className="mb-2 w-fit text-[11px] font-medium uppercase tracking-wider text-primary/80 hover:text-primary"
          >
            {category.name}
          </Link>
        )}

        {/* 标题 */}
        <h3 className="mb-2 line-clamp-2 text-[1.0625rem] font-semibold leading-snug tracking-tight">
          <Link to={`/post/${post.id}`} className="transition-colors hover:text-primary">
            {post.title}
          </Link>
        </h3>

        {/* 摘要 */}
        <p className="line-clamp-2 flex-1 text-sm leading-relaxed text-muted-foreground">
          {post.excerpt || '暂无摘要'}
        </p>

        {/* 元信息一行 */}
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
              {initial}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {authorName}
              <span className="mx-1.5 opacity-50">·</span>
              {formatDistanceToNow(createdAt, { addSuffix: true, locale: zhCN })}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isAdminUser && (
              <Link
                to={`/edit/${post.id}`}
                onClick={(e) => e.stopPropagation()}
                className="rounded p-1.5 text-muted-foreground opacity-0 transition hover:bg-muted hover:text-primary group-hover:opacity-100"
                aria-label="编辑文章"
              >
                <Pencil size={14} />
              </Link>
            )}
            <button
              type="button"
              onClick={handleToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? '取消收藏' : '收藏文章'}
              className={`rounded p-1.5 transition hover:bg-muted ${
                isFavorite ? 'text-primary' : 'text-muted-foreground hover:text-primary'
              }`}
            >
              {isFavorite ? <BookmarkCheck size={14} className="fill-current" /> : <Bookmark size={14} />}
            </button>
          </div>
        </div>

        {/* 标签：悬浮时才显示，减少静态噪音 */}
        {tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {tags.map(
              (tag) =>
                tag && (
                  <Link
                    key={tag.id}
                    to={`/tag/${tag.slug}`}
                    className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground transition hover:bg-accent hover:text-accent-foreground"
                  >
                    #{tag.name}
                  </Link>
                )
            )}
          </div>
        )}
      </div>
    </article>
  );
};

export default PostCard;
