/**
 * 我的文章（M1-05 归档与回收站）
 *
 * 交互：分段控件切换草稿 / 已发布 / 已归档 / 回收站，带数量。
 * 每个条目提供与状态匹配的操作：编辑、归档、恢复、删除。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, Download, Loader2, PenLine, RotateCcw } from 'lucide-react';
import {
  api,
  ApiError,
  type ApiMyPost,
  type ApiMyPostCounts,
  type MyPostBucket,
} from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import Navbar from '@/components/Navbar';

const BUCKETS: Array<{ key: MyPostBucket; label: string }> = [
  { key: 'published', label: '已发布' },
  { key: 'draft', label: '草稿' },
  { key: 'archived', label: '已归档' },
  { key: 'deleted', label: '回收站' },
];

const MyPosts = () => {
  const { toast } = useToast();
  const [bucket, setBucket] = useState<MyPostBucket>('published');
  const [posts, setPosts] = useState<ApiMyPost[]>([]);
  const [counts, setCounts] = useState<ApiMyPostCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (target: MyPostBucket) => {
      setLoading(true);
      try {
        const res = await api.myPosts.list(target);
        setPosts(res.items);
        setCounts(res.counts);
      } catch (err) {
        toast({
          title: err instanceof ApiError ? err.message : '加载失败',
          variant: 'destructive',
        });
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    void load(bucket);
  }, [bucket, load]);

  const run = async (id: string, action: () => Promise<unknown>, success: string) => {
    setBusyId(id);
    try {
      await action();
      toast({ title: success });
      await load(bucket);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : '操作失败',
        variant: 'destructive',
      });
    } finally {
      setBusyId(null);
    }
  };

  const confirmRun = (
    message: string,
    id: string,
    action: () => Promise<unknown>,
    success: string
  ) => {
    if (!window.confirm(message)) return;
    void run(id, action, success);
  };

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-4xl px-6 pb-20 pt-24 sm:px-8">
        <header className="mb-8 flex items-end justify-between gap-4">
          <h1 className="text-[2rem] font-semibold tracking-tight">我的文章</h1>
          <Link
            to="/create"
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90"
          >
            <PenLine size={15} />
            写文章
          </Link>
        </header>

        {/* 分段控件 */}
        <div className="mb-6 flex flex-wrap gap-1 border-b border-border">
          {BUCKETS.map((item) => {
            const active = bucket === item.key;
            const count = counts?.[item.key] ?? 0;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setBucket(item.key)}
                className={`-mb-px flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm transition ${
                  active
                    ? 'border-foreground font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
                {count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-xs ${
                      active ? 'bg-secondary text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : posts.length === 0 ? (
          <p className="py-20 text-center text-sm text-muted-foreground">
            {bucket === 'deleted' ? '回收站是空的' : '这里还没有文章'}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {posts.map((post) => (
              <li key={post.id} className="flex items-center gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <Link
                    to={post.status === 'published' ? `/post/${post.id}` : `/edit/${post.id}`}
                    className="block truncate text-[15px] font-medium transition hover:text-primary"
                  >
                    {post.title || '未命名'}
                  </Link>
                  <p className="mt-1 truncate text-sm text-muted-foreground">
                    {post.category_name ?? '未分类'}
                    {post.deleted_at && ' · 已删除'}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {bucket !== 'deleted' && (
                    <button
                      type="button"
                      onClick={() => api.myPosts.exportOne(post.id)}
                      className="rounded-full p-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                      aria-label="导出 Markdown"
                      title="导出 Markdown"
                    >
                      <Download size={15} />
                    </button>
                  )}
                  {bucket === 'published' && (
                    <>
                      <Link
                        to={`/edit/${post.id}`}
                        className="rounded-full px-3 py-1.5 text-sm transition hover:bg-secondary"
                      >
                        编辑
                      </Link>
                      <button
                        type="button"
                        disabled={busyId === post.id}
                        onClick={() =>
                          confirmRun(
                            '归档后文章会从首页消失，作者仍可查看。确定归档？',
                            post.id,
                            () => api.posts.archive(post.id),
                            '已归档'
                          )
                        }
                        className="rounded-full p-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                        aria-label="归档"
                      >
                        <Archive size={15} />
                      </button>
                    </>
                  )}

                  {(bucket === 'draft' || bucket === 'archived') && (
                    <>
                      <Link
                        to={`/edit/${post.id}`}
                        className="rounded-full px-3 py-1.5 text-sm transition hover:bg-secondary"
                      >
                        编辑
                      </Link>
                      {bucket === 'draft' && (
                        <button
                          type="button"
                          disabled={busyId === post.id}
                          onClick={() => void run(post.id, () => api.posts.publish(post.id), '已发布')}
                          className="rounded-full px-3 py-1.5 text-sm text-primary transition hover:bg-secondary"
                        >
                          发布
                        </button>
                      )}
                    </>
                  )}

                  {bucket === 'deleted' && (
                    <button
                      type="button"
                      disabled={busyId === post.id}
                      onClick={() => void run(post.id, () => api.posts.restore(post.id), '已恢复')}
                      className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm text-primary transition hover:bg-secondary"
                    >
                      <RotateCcw size={14} />
                      恢复
                    </button>
                  )}

                  {bucket !== 'deleted' && (
                    <button
                      type="button"
                      disabled={busyId === post.id}
                      onClick={() =>
                        confirmRun(
                          '删除后 30 天内可在回收站恢复。确定删除？',
                          post.id,
                          () => api.posts.softDelete(post.id),
                          '已移入回收站'
                        )
                      }
                      className="rounded-full px-3 py-1.5 text-sm text-destructive transition hover:bg-destructive/10"
                    >
                      删除
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
};

export default MyPosts;