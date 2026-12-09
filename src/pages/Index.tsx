/**
 * 首页（M1：服务端分页 + 服务端搜索）
 *
 * 交互约定：
 * - 搜索防抖 400ms，服务端检索，不本地过滤
 * - 2026-12-09 评审（D-03/D-04）：分类筛选条移除，标签横滑成为唯一筛选维度；
 *   categoryId 参数链路保留（服务端 + API 客户端），仅前台不再出现
 * - 标签切换重置分页
 * - 「加载更多」游标追加，不重复不遗漏
 * - 无多余小字：只在必要处给数量与状态
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useReveal } from '@/hooks/useReveal';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, Search } from 'lucide-react';
import { api, ApiError, type ApiPostSummary, type ApiTaxonomy } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import Navbar from '@/components/Navbar';
import PostCard from '@/components/PostCard';

const PAGE_SIZE = 24;

const Index = () => {
  const { isAuthenticated, isActiveMember, user } = useAuth();

  const [posts, setPosts] = useState<ApiPostSummary[]>([]);
  const [taxonomy, setTaxonomy] = useState<ApiTaxonomy>({ categories: [], tags: [] });
  const [tagId, setTagId] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const listRef = useReveal<HTMLDivElement>();
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  // 分类与标签只取一次
  useEffect(() => {
    api.members
      .taxonomy()
      .then(setTaxonomy)
      .catch(() => setTaxonomy({ categories: [], tags: [] }));
  }, []);

  // 搜索防抖
  useEffect(() => {
    const timer = setTimeout(() => setSearchQuery(searchInput.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  /** 首页/筛选变化时重置并加载 */
  const loadFirst = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.posts.list({
        limit: PAGE_SIZE,
        search: searchQuery || undefined,
        tagId: tagId || undefined,
      });
      if (id !== requestId.current) return; // 已被新请求取代
      setPosts(res.items);
      setCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(
        err instanceof ApiError && err.code === 'network'
          ? '无法连接到服务器，请检查网络后重试'
          : '加载文章失败，请稍后重试'
      );
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [searchQuery, tagId]);

  useEffect(() => {
    window.scrollTo(0, 0);
    void loadFirst();
  }, [loadFirst]);

  /** 加载更多 */
  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.posts.list({
        limit: PAGE_SIZE,
        search: searchQuery || undefined,
        tagId: tagId || undefined,
        cursor,
      });
      setPosts((prev) => [...prev, ...res.items]);
      setCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } catch {
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  };

  const hasFilter = Boolean(searchQuery || tagId);
  const clearFilters = () => {
    setSearchInput('');
    setTagId('');
  };

  /** 今日（本地时区 0 点后）发布的文章数——来自已加载的第一页，仅作参考计数（A-03） */
  const newTodayCount = (() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return posts.filter((p) => {
      const t = new Date(p.published_at ?? p.created_at);
      return t >= start;
    }).length;
  })();

  return (
    <>
      <Navbar />

      {/* Hero —— jbenergies 式：eyebrow 引导行 + 三行断行标题，末行强调色收尾；文艺背景层 */}
      <section className="relative border-b border-border">
        <div className="aurora-bg" aria-hidden />
        <div className="relative mx-auto w-full max-w-6xl px-6 pb-16 pt-20 sm:px-8 sm:pb-20 sm:pt-28">
          <div className="animate-rise">
            <p className="flex items-center gap-3 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
              <span className="h-px w-10 bg-border" aria-hidden />
              一个由邀请加入的小型社区
            </p>
          </div>
          <h1 className="mt-6 max-w-3xl animate-rise delay-1 text-hero">
            {isActiveMember ? (
              <>
                欢迎回来，
                <br />
                {user?.display_name || user?.username}
              </>
            ) : (
              <>
                认真写，
                <br />
                给愿意读的人。
                <br />
                <span className="text-primary">文章不出圈子。</span>
              </>
            )}
          </h1>
          {/* 成员：今日新文章数（A-03），点击平滑滚动到列表 */}
          {isActiveMember && (
            <p className="mt-5 animate-rise delay-1 text-[15px] text-muted-foreground">
              <a
                href="#post-list"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById('post-list')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="border-b border-dashed border-muted-foreground/50 transition hover:text-foreground"
              >
                今天有 <b className="font-semibold text-foreground">{newTodayCount} 篇新文章</b> →
              </a>
            </p>
          )}
          <div className="mt-10 flex flex-wrap items-center gap-3 animate-rise delay-2">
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
                  className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-[15px] font-medium text-primary-foreground transition hover:opacity-90"
                >
                  登录
                </Link>
                <Link
                  to="/register"
                  className="group inline-flex items-center gap-2 rounded-full border border-border px-6 py-3 text-[15px] font-medium transition hover:bg-secondary"
                >
                  用邀请码加入
                  <ArrowRight size={15} className="text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </Link>
              </>
            )}
          </div>

          {/* 搜索 */}
          <div className="relative mt-12 max-w-xl animate-rise delay-3">
            <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="搜索文章"
              aria-label="搜索文章"
              className="h-[3.25rem] w-full rounded-full border border-border bg-card pl-12 pr-5 text-[15px] outline-none transition focus:border-primary/40 focus:ring-4 focus:ring-primary/10"
            />
          </div>
        </div>
      </section>

      {/* 标签筛选（2026-12-09 评审：取代分类筛选条；无标签时不显示） */}
      {taxonomy.tags.length > 0 && (
        <div className="sticky top-16 z-30 border-b border-border bg-background/80 backdrop-blur-xl">
          <div className="mx-auto flex w-full max-w-6xl items-center gap-1 overflow-x-auto px-6 py-3 sm:px-8">
            <button
              type="button"
              onClick={() => setTagId('')}
              className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition ${
                !tagId
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              }`}
            >
              全部
            </button>
            {taxonomy.tags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={() => setTagId(tagId === tag.id ? '' : tag.id)}
                className={`shrink-0 rounded-full px-4 py-1.5 text-sm transition ${
                  tagId === tag.id
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                }`}
              >
                {tag.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 文章列表 —— jbenergies 式章节编号 */}
      <main id="post-list" ref={listRef} className="mx-auto w-full max-w-6xl px-6 pb-20 pt-14 sm:px-8">
        {!loading && !error && (
          <div className="reveal mb-10">
            <p className="section-eyebrow">
              <span className="text-foreground/80">{hasFilter ? '筛选' : '最新'}</span>
            </p>
            <h2 className="text-display">
              {hasFilter ? '筛选结果' : '来自成员的最新文章'}
            </h2>
          </div>
        )}
        {loading ? (
          <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-72 animate-pulse rounded-[1.125rem] bg-secondary" />
            ))}
          </div>
        ) : error ? (
          <div className="py-24 text-center">
            <p className="text-sm text-destructive">{error}</p>
            <button
              type="button"
              onClick={() => void loadFirst()}
              className="mt-5 rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
            >
              重试
            </button>
          </div>
        ) : posts.length === 0 ? (
          <div className="py-24 text-center">
            <p className="text-sm text-muted-foreground">
              {hasFilter ? '没有符合条件的文章' : isActiveMember ? '还没有文章' : '加入社区后可以看到全部内容'}
            </p>
            <div className="mt-6 flex justify-center gap-3">
              {hasFilter && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
                >
                  清除筛选
                </button>
              )}
              {!hasFilter && isActiveMember && (
                <Link
                  to="/create"
                  className="rounded-full bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90"
                >
                  写第一篇
                </Link>
              )}
            </div>
          </div>
        ) : (
          <>
            {hasFilter && (
              <div className="mb-8 flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  {searchQuery ? `“${searchQuery}” 的结果` : '筛选结果'}
                </p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-sm text-primary hover:underline"
                >
                  清除
                </button>
              </div>
            )}

            <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
              {posts.map((post, index) => (
                <PostCard key={post.id} post={post} index={index} />
              ))}
            </div>

            {hasMore && (
              <div className="mt-12 flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="inline-flex items-center gap-2 rounded-full border border-border px-7 py-3 text-sm font-medium transition hover:bg-secondary disabled:opacity-50"
                >
                  {loadingMore && <Loader2 size={15} className="animate-spin" />}
                  {loadingMore ? '加载中' : '加载更多'}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
};

export default Index;