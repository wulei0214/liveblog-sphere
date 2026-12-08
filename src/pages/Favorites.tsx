/**
 * 我的收藏（M1-04）
 *
 * 私人列表，仅本人可见。卡片复用 PostCard，保持视觉统一。
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { api, type ApiFavoriteItem, type ApiPostSummary } from '@/lib/api';
import Navbar from '@/components/Navbar';
import PostCard from '@/components/PostCard';

/** 收藏条目 → 卡片所需形状（字段映射集中一处） */
const toSummary = (item: ApiFavoriteItem): ApiPostSummary => ({
  id: item.post_id,
  title: item.title,
  slug: item.slug,
  excerpt: item.excerpt,
  cover_image_path: item.cover_image_path,
  status: item.status as ApiPostSummary['status'],
  visibility: 'members',
  published_at: item.published_at,
  created_at: item.post_created_at,
  updated_at: item.post_created_at,
  category_id: null,
  category_name: null,
  author_id: item.author_id,
  author_username: item.author_username,
  author_display_name: item.author_display_name,
});

const Favorites = () => {
  const [items, setItems] = useState<ApiFavoriteItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.favorites
      .list()
      .then((res) => setItems(res.items))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-6xl px-6 pb-20 pt-24 sm:px-8">
        <h1 className="mb-8 text-[2rem] font-semibold tracking-tight">我的收藏</h1>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : items.length === 0 ? (
          <div className="py-20 text-center">
            <p className="text-sm text-muted-foreground">还没有收藏任何文章</p>
            <Link
              to="/"
              className="mt-6 inline-block rounded-full border border-border px-6 py-2.5 text-sm transition hover:bg-secondary"
            >
              去看看
            </Link>
          </div>
        ) : (
          <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item, index) => (
              <PostCard key={item.post_id} post={toSummary(item)} index={index} />
            ))}
          </div>
        )}
      </main>
    </>
  );
};

export default Favorites;