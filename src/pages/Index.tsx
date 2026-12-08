/**
 * 首页（重写：对接 /api/posts，Apple 风格）
 *
 * 结构：Hero（大标题 + 搜索）→ 分类筛选 → 三列卡片网格
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, Search } from 'lucide-react';
import { api, ApiError, type ApiPostSummary, type ApiTaxonomy } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import Navbar from '@/components/Navbar';
import PostCard from '@/components/PostCard';

const Index = () => {
  const { isAuthenticated, isActiveMember, user } = useAuth();

  const [posts, setPosts] = useState<ApiPostSummary[]>([]);
  const [taxonomy, setTaxonomy] = useState<ApiTaxonomy>({ categories: [], tags: [] });
  const [categoryId, setCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    let cancelled = false;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [list, tax] = await Promise.all([
          api.posts.list({ limit: 60 }),
          api.members.taxonomy().catch(() => ({ categories: [], tags: [] })),
        ]);
        if (cancelled) return;
        setPosts(list.items);
        setTaxonomy(tax);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.code === 'network'
            ? '无法连接到服务器，请检查网络后重试。'
            : '加载文章失败，请稍后重试。'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return posts.filter((post) => {
      if (categoryId !== 'all' && post.category_id !== categoryId) return false;
      if (!keyword) return true;
      return (
        post.title.toLowerCase().includes(keyword) ||
        (post.excerpt ?? '').toLowerCase().includes(keyword) ||
        post.author_username.toLowerCase().includes(keyword)
      );
    });
  }, [posts, categoryId, searchQuery]);

  const hasFilter = categoryId !== 'all' || searchQuery.trim() !== '';

  return (
    <>
      <Navbar />

      {/* Hero */}
      <section className="border-b border-border">
        <div className="mx-auto w-full max-w-6xl px-6 pb-16 pt-24 sm:px-8 sm:pb-20 sm:pt-32">
          <p className="mb-5 animate-rise text-sm font-medium text-primary">
            {isActiveMember ? '欢迎回来，' + (user?.display_name || user?.username) : '邀请制内容社区'}
          </p>
          <h1 className="text-hero animate-rise delay-1 max-w-4xl">
            认真写，
            <br />
            给愿意读的人。
          </h1>
          <p className="animate-rise delay-2 mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
            一个由邀请加入的小型社区。没有算法，没有信息流焦虑——只有成员的文章和讨论。
          </p>

          <div className="animate-rise delay-3 mt-10 flex flex-wrap items-center gap-4">
            {isAuthenticated ? (
              <Link
                to="/create"
                className="group inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-[15px] font-medium text-primary-foreground transition hover:opacity-90"
              >
                写一篇文章
                <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="group inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-[15px] font-medium text-primary-foreground transition hover:opacity-90"
                >
                  登录
                  <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center rounded-full border border-border px-6 py-3 text-[15px] font-medium transition hover:bg-secondary"
                >
                  用邀请码加入
                </Link>
              </>
            )}
          </div>

          {/* 搜索 */}
          <div className="animate-rise delay-4 relative mt-12 max-w-xl">
            <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索文章、作者"
              aria-label="搜索文章"
              className="h-13 h-[3.25rem] w-full rounded-full border border-border bg-card pl-12 pr-5 text-[15px] outline-none transition focus:border-primary/40 focus:ring-4 focus:ring-primary/10"
            />
          </div>
        </div>
      </section>

      {/* 分类筛选 */}
      <div className="sticky top-16 z-30 border-b border-border bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-2 overflow-x-auto px-6 py-3 sm:px-8">
          <button
            type="button"
            onClick={() => setCategoryId('all')}
            className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition ${
              categoryId === 'all'
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
            }`}
          >
            全部
          </button>
          {taxonomy.categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setCategoryId(categoryId === category.id ? 'all' : category.id)}
              className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition ${
                categoryId === category.id
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              }`}
            >
              {category.name}
            </button>
          ))}
        </div>
      </div>

      {/* 文章 */}
      <main className="mx-auto w-full max-w-6xl px-6 py-14 sm:px-8">
        {loading ? (
          <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-80 animate-pulse rounded-[1.125rem] bg-secondary" />
            ))}
          </div>
        ) : error ? (
          <div className="py-24 text-center">
            <p className="text-sm text-destructive">{error}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
            >
              重新加载
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-24 text-center">
            <p className="text-sm text-muted-foreground">
              {hasFilter
                ? '没有符合条件的文章'
                : posts.length === 0
                  ? isActiveMember
                    ? '还没有文章，来写第一篇吧。'
                    : '还没有公开的文章。加入社区后可以看到全部内容。'
                  : '暂无文章'}
            </p>
            {hasFilter && (
              <button
                type="button"
                onClick={() => {
                  setCategoryId('all');
                  setSearchQuery('');
                }}
                className="mt-5 rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
              >
                清除筛选
              </button>
            )}
            {!hasFilter && posts.length === 0 && isActiveMember && (
              <Link
                to="/create"
                className="mt-6 inline-block rounded-full bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground"
              >
                写第一篇
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((post, index) => (
                <PostCard key={post.id} post={post} index={index} />
              ))}
            </div>
            <p className="mt-14 text-center text-sm text-muted-foreground">
              共 {filtered.length} 篇文章
              {hasFilter && `（全部 ${posts.length} 篇）`}
            </p>
          </>
        )}
      </main>
    </>
  );
};

export default Index;