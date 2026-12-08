/**
 * 首页（视觉层重写）
 *
 * 结构调整：Hero（标题+搜索）→ 筛选条（分类/标签/排序）→ 文章网格。
 * 保留原有筛选与排序逻辑（filterAndSortPosts），只是重排信息层级。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { getAllPosts, getAllCategories, getAllTags } from '../lib/data';
import type { Post } from '../models/Post';
import type { Category } from '../repositories/categoryRepository';
import type { Tag } from '../repositories/tagRepository';
import { filterAndSortPosts } from '../lib/postListUtils.js';
import Navbar from '../components/Navbar';
import PostCard from '../components/PostCard';

const SORT_OPTIONS = [
  { value: 'newest', label: '最新发布' },
  { value: 'oldest', label: '最早发布' },
  { value: 'popular', label: '最多阅读' },
] as const;

const Index = () => {
  const [posts, setPosts] = useState<Post[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [popularTags, setPopularTags] = useState<Tag[]>([]);
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryId, setCategoryId] = useState('all');
  const [tagId, setTagId] = useState('all');
  const [sortBy, setSortBy] = useState<string>('newest');
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    setPosts(getAllPosts());
    setCategories(getAllCategories());
    const tags = getAllTags();
    setAllTags(tags);
    setPopularTags(tags.slice(0, 8));
    setIsLoaded(true);
  }, []);

  const tagNames = useMemo(() => new Map(allTags.map((tag) => [tag.id, tag.name])), [allTags]);
  const filteredPosts = useMemo(
    () => filterAndSortPosts(posts, { query: searchQuery, categoryId, tagId, sortBy, tagNames }),
    [posts, searchQuery, categoryId, tagId, sortBy, tagNames]
  );

  const hasActiveFilters = searchQuery.trim() !== '' || categoryId !== 'all' || tagId !== 'all';
  const clearFilters = () => {
    setSearchQuery('');
    setCategoryId('all');
    setTagId('all');
    setSortBy('newest');
  };


  return (
    <>
      <Navbar />

      {/* Hero */}
      <section className="border-b border-border/60 bg-gradient-to-b from-accent/40 to-background">
        <div className="mx-auto w-full max-w-6xl px-5 pb-12 pt-16 sm:px-8 sm:pt-20">
          <p className="mb-4 text-xs font-medium uppercase tracking-[0.2em] text-primary/70">
            邀请制内容社区
          </p>
          <h1 className="max-w-3xl text-4xl font-semibold leading-[1.15] tracking-tight sm:text-5xl">
            认真写一点东西，
            <br className="hidden sm:block" />
            给愿意读的人看。
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-muted-foreground">
            这是一个由邀请加入的小型社区。成员可以发布文章、阅读交流、评论与收藏——
            没有算法推荐，只有人和文字。
          </p>

          {/* 搜索 */}
          <div className="relative mt-8 max-w-lg">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索标题、摘要或标签，输入后自动筛选…"
              className="h-12 w-full rounded-full border border-border bg-card pl-11 pr-4 text-sm shadow-soft outline-none transition placeholder:text-muted-foreground/70 focus:border-primary/40 focus:ring-2 focus:ring-primary/15"
              aria-label="搜索文章"
            />
          </div>
        </div>
      </section>

      {/* 筛选条 */}
      <div className="sticky top-16 z-30 border-b border-border/60 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-2 px-5 py-3 sm:px-8">
          <span className="mr-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <SlidersHorizontal size={13} /> 筛选
          </span>

          <button
            type="button"
            onClick={() => setCategoryId('all')}
            className={`rounded-full px-3 py-1.5 text-xs transition ${
              categoryId === 'all'
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            }`}
          >
            全部
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryId(categoryId === c.id ? 'all' : c.id)}
              className={`rounded-full px-3 py-1.5 text-xs transition ${
                categoryId === c.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              }`}
            >
              {c.name}
            </button>
          ))}

          {popularTags.length > 0 && <span className="mx-1 h-4 w-px bg-border" aria-hidden />}
          {popularTags.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTagId(tagId === t.id ? 'all' : t.id)}
              className={`rounded-full px-3 py-1.5 text-xs transition ${
                tagId === t.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              #{t.name}
            </button>
          ))}

          <div className="flex items-center gap-2 sm:ml-auto">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                <X size={12} /> 清除
              </button>
            )}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-8 rounded-full border border-border bg-card px-3 text-xs text-foreground outline-none transition focus:border-primary/40"
              aria-label="排序方式"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 文章区 */}
      <main className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8">
        {!isLoaded ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-72 animate-pulse rounded-xl bg-muted/60" />
            ))}
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="py-24 text-center">
            <p className="text-sm text-muted-foreground">
              {searchQuery.trim() ? `没有找到与「${searchQuery}」相关的文章` : '这里还没有文章'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-4 rounded-full border border-border px-4 py-2 text-xs transition hover:bg-muted"
              >
                清除全部筛选
              </button>
            )}
          </div>
        ) : (
          <>
            {/* 统一三列网格：避免大小卡片混排造成的视觉跳变 */}
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {filteredPosts.map((post, i) => (
                <PostCard key={post.id} post={post} index={i} />
              ))}
            </div>

            <p className="mt-10 text-center text-xs text-muted-foreground">
              共 {filteredPosts.length} 篇文章
              {hasActiveFilters ? `（已筛选，全部 ${posts.length} 篇）` : ''}
            </p>
          </>
        )}
      </main>
    </>
  );
};

export default Index;
