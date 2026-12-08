/**
 * 作者主页（Apple 风格重写）
 *
 * 数据：成员资料来自 /api/members（仅 active 成员可见），文章来自 /api/posts 过滤作者。
 * 若访问者无权限查看目标资料，服务端返回 403，此处降级为提示。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { api, type ApiMember, type ApiPostSummary } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import Navbar from '@/components/Navbar';
import PostCard from '@/components/PostCard';

const Profile = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();

  const [member, setMember] = useState<ApiMember | null>(null);
  const [posts, setPosts] = useState<ApiPostSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);

  const isSelf = Boolean(user && id && user.id === id);

  useEffect(() => {
    window.scrollTo(0, 0);
    if (!id) return;
    let cancelled = false;

    (async () => {
      setLoading(true);
      setDenied(false);
      try {
        const [memberList, postList] = await Promise.all([
          api.members.list(),
          api.posts.list({ limit: 100 }),
        ]);
        if (cancelled) return;
        const found = memberList.items.find((m) => m.id === id) ?? null;
        setMember(found);
        setPosts(postList.items.filter((p) => p.author_id === id));
      } catch {
        if (!cancelled) setDenied(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id]);

  const joinedText = useMemo(() => {
    if (!member?.joined_at) return null;
    return formatDistanceToNow(new Date(member.joined_at), { addSuffix: true, locale: zhCN });
  }, [member?.joined_at]);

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

  if (denied || !member) {
    return (
      <>
        <Navbar />
        <div className="mx-auto max-w-lg px-6 py-28 text-center">
          <h1 className="text-2xl font-semibold">
            {denied ? '无权查看此成员' : '成员不存在'}
          </h1>
          <p className="mt-3 text-muted-foreground">
            {denied ? '你需要以有效成员身份登录后才能查看成员资料。' : '该成员可能已离开社区。'}
          </p>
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

  const display = member.display_name || member.username;
  const initial = display.trim().slice(0, 1).toUpperCase();

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-5xl px-6 pb-24 pt-28 sm:px-8">
        {/* 资料头 */}
        <header className="animate-rise flex flex-col items-start gap-6 border-b border-border pb-12 sm:flex-row sm:items-center">
          {member.avatar_url ? (
            <img
              src={member.avatar_url}
              alt=""
              className="h-20 w-20 rounded-full object-cover"
            />
          ) : (
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-secondary text-2xl font-semibold">
              {initial}
            </span>
          )}

          <div className="min-w-0 flex-1">
            <h1 className="text-display truncate">{display}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              @{member.username}
              {joinedText && (
                <>
                  <span className="mx-2 opacity-40">·</span>
                  {joinedText}加入
                </>
              )}
            </p>
            {member.bio && (
              <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-foreground/80">
                {member.bio}
              </p>
            )}
          </div>

          {isSelf && (
            <Link
              to="/profile-settings"
              className="shrink-0 rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
            >
              编辑资料
            </Link>
          )}
        </header>

        {/* 文章 */}
        <section className="mt-12">
          <h2 className="mb-6 text-lg font-semibold">
            文章
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {posts.length} 篇
            </span>
          </h2>

          {posts.length === 0 ? (
            <p className="py-12 text-sm text-muted-foreground">
              {isSelf ? '你还没有发布文章。' : '这位成员还没有公开文章。'}
            </p>
          ) : (
            <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
              {posts.map((post, index) => (
                <PostCard key={post.id} post={post} index={index} />
              ))}
            </div>
          )}
        </section>
      </main>
    </>
  );
};

export default Profile;