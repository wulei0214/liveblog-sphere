/**
 * 文章详情页（Apple 风格重写）
 *
 * 结构：返回 → 标题 + 元信息 → 正文（prose 排版）→ 评论。
 * 数据来源：GET /api/posts/:id（按可见性由服务端控制 404）。
 */
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { ArrowLeft, Bookmark, BookmarkCheck, Flag, Loader2, Trash2 } from 'lucide-react';
import ReportDialog from '@/components/ReportDialog';
import { api, ApiError, type ApiPostDetail, type ApiComment } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import Navbar from '@/components/Navbar';
import CommentSection from '@/components/post/CommentSection';

const Post = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, permissions } = useAuth();
  const { toast } = useToast();

  const [post, setPost] = useState<ApiPostDetail | null>(null);
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [favorited, setFavorited] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const isAuthor = Boolean(user && post && user.id === post.author_id);
  const canCollect = Boolean(user && user.membershipStatus === 'active');

  // 收藏状态（登录且为 active 成员时查询）
  useEffect(() => {
    if (!user || user.membershipStatus !== 'active' || !id) {
      setFavorited(false);
      return;
    }
    let cancelled = false;
    api.posts
      .detail(id)
      .then(({ post: detail }) => {
        if (cancelled) return;
        return api.favorites.status(detail.id);
      })
      .then((res) => {
        if (!cancelled && res) setFavorited(res.favorited);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, id]);

  const handleToggleFavorite = async () => {
    if (!post) return;
    try {
      const res = await api.favorites.toggle(post.id);
      setFavorited(res.favorited);
      toast({ title: res.favorited ? '已加入收藏' : '已取消收藏' });
    } catch (err) {
      toast({
        title: err instanceof Error ? err.message : '收藏失败',
        variant: 'destructive',
      });
    }
  };

  useEffect(() => {
    window.scrollTo(0, 0);
    if (!id) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const { post: detail } = await api.posts.detail(id);
        if (cancelled) return;
        setPost(detail);
        try {
          const { items } = await api.comments.listByPost(detail.id);
          if (!cancelled) setComments(items);
        } catch {
          /* 评论读取失败不影响正文 */
        }
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.code === 'not_found'
            ? '文章不存在，或你没有访问权限。'
            : '加载文章失败，请稍后重试。'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id]);

  const handleDelete = async () => {
    if (!post || !window.confirm('确定删除这篇文章？删除后可在 30 天内恢复。')) return;
    try {
      await api.posts.softDelete(post.id);
      toast({ title: '已删除', description: '文章已移入回收站，30 天内可恢复。' });
      navigate('/');
    } catch (err) {
      toast({
        title: '删除失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    }
  };

  const handlePublish = async () => {
    if (!post) return;
    try {
      await api.posts.publish(post.id);
      const { post: refreshed } = await api.posts.detail(post.id);
      setPost(refreshed);
      toast({ title: '已发布', description: '其他成员现在可以看到这篇文章了。' });
    } catch (err) {
      toast({
        title: '发布失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    }
  };

  if (loading) {
    return (
      <>
        <Navbar />
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </>
    );
  }

  if (error || !post) {
    return (
      <>
        <Navbar />
        <div className="mx-auto max-w-2xl px-6 py-28 text-center">
          <h1 className="text-2xl font-semibold">{error ?? '文章不存在'}</h1>
          <Link
            to="/"
            className="mt-8 inline-flex items-center gap-1.5 rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
          >
            <ArrowLeft size={15} /> 返回首页
          </Link>
        </div>
      </>
    );
  }

  const createdAt = new Date(post.published_at ?? post.created_at);

  return (
    <>
      <Navbar />
      <article className="mx-auto w-full max-w-[46rem] px-6 pb-24 pt-28 sm:px-8">
        {/* 返回 */}
        <Link
          to="/"
          className="mb-10 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft size={15} /> 全部文章
        </Link>

        {/* 标题区 */}
        <header className="animate-rise">
          {post.category_name && (
            <p className="mb-4 text-xs font-medium uppercase tracking-[0.18em] text-primary">
              {post.category_name}
            </p>
          )}
          <h1 className="text-display">{post.title}</h1>

          <div className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">
              {post.author_display_name || post.author_username}
            </span>
            <span className="h-3.5 w-px bg-border" aria-hidden />
            <time dateTime={createdAt.toISOString()}>
              {formatDistanceToNow(createdAt, { addSuffix: true, locale: zhCN })}
            </time>
            {post.status !== 'published' && (
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs">
                {post.status === 'draft' ? '草稿' : '已归档'}
              </span>
            )}
          </div>

          {/* 作者操作 */}
          {isAuthor && (
            <div className="mt-6 flex flex-wrap gap-2">
              {post.status !== 'published' && permissions.publishPosts && (
                <button
                  type="button"
                  onClick={handlePublish}
                  className="rounded-full bg-primary px-4 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90"
                >
                  发布
                </button>
              )}
              <Link
                to={`/edit/${post.id}`}
                className="rounded-full border border-border px-4 py-2 text-xs transition hover:bg-secondary"
              >
                编辑
              </Link>
              <button
                type="button"
                onClick={handleDelete}
                className="flex items-center gap-1 rounded-full border border-border px-4 py-2 text-xs text-destructive transition hover:bg-destructive/5"
              >
                <Trash2 size={13} /> 删除
              </button>
            </div>
          )}

          {/* 收藏与举报（所有 active 成员可用） */}
          {!isAuthor && canCollect && (
            <div className="mt-6 flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleFavorite}
                aria-pressed={favorited}
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium transition ${
                  favorited
                    ? 'border-primary/30 bg-primary/5 text-primary'
                    : 'border-border text-muted-foreground hover:bg-secondary hover:text-foreground'
                }`}
              >
                {favorited ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                {favorited ? '已收藏' : '收藏'}
              </button>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs text-muted-foreground transition hover:bg-secondary hover:text-foreground"
              >
                <Flag size={14} />
                举报
              </button>
            </div>
          )}
        </header>

        {post.cover_image_path && (
          <img
            src={post.cover_image_path}
            alt=""
            className="mt-12 w-full rounded-[1.125rem] object-cover"
          />
        )}

        {/* 正文 */}
        <div className="prose mt-12">
          <ReactMarkdown>{post.content_markdown}</ReactMarkdown>
        </div>

        {/* 标签 */}
        {post.tag_names?.length > 0 && (
          <div className="mt-12 flex flex-wrap gap-2">
            {post.tag_names.map((name) => (
              <span
                key={name}
                className="rounded-full bg-secondary px-3 py-1 text-xs text-muted-foreground"
              >
                #{name}
              </span>
            ))}
          </div>
        )}

        <hr className="my-14 border-border" />

        <CommentSection
          postId={post.id}
          initialComments={comments}
          canComment={Boolean(user?.membershipStatus === 'active')}
          currentUserId={user?.id ?? null}
        />
      </article>

      <ReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        targetType="post"
        targetId={post.id}
      />
    </>
  );
};

export default Post;