/**
 * 通知铃铛（C-13）
 *
 * Navbar 上的铃铛图标 + 未读数徽章；点击展开通知列表。
 * 两类通知：回复 / 内容治理。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { api, ApiError, type ApiNotification } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';

const NotificationBell: React.FC = () => {
  const { isAuthenticated, isActiveMember } = useAuth();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ApiNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    if (!isAuthenticated || !isActiveMember) return;
    try {
      const count = await api.notifications.unreadCount();
      setUnread(count.count);
    } catch {
      /* 静默 */
    }
  }, [isAuthenticated, isActiveMember]);

  // 轮询未读数（30 秒）
  useEffect(() => {
    if (!isAuthenticated || !isActiveMember) return;
    void refresh();
    pollTimer.current = setInterval(() => void refresh(), 30_000);
    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
    };
  }, [isAuthenticated, isActiveMember, refresh]);

  const openList = useCallback(async () => {
    setOpen(true);
    setLoading(true);
    try {
      const res = await api.notifications.list();
      setItems(res.items);
      setUnread(res.unread);
    } catch (err) {
      if (err instanceof ApiError && err.code !== 'unauthenticated') {
        console.error('通知加载失败', err);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const markAll = async () => {
    try {
      await api.notifications.markAllRead();
      setItems((prev) => prev.map((n) => ({ ...n, read_at: new Date().toISOString() })));
      setUnread(0);
    } catch {
      /* 静默 */
    }
  };

  const describe = (n: ApiNotification): { text: string; href: string } => {
    const who = n.actor_display_name || n.actor_username || '有人';
    if (n.type === 'reply') {
      const preview = (n.payload?.preview as string) ?? '';
      return {
        text: `${who} 回复了你：${preview}`,
        href: n.post_uuid ? `/post/${n.post_uuid}` : '/',
      };
    }
    const action = (n.payload?.action as string) === 'hidden' ? '隐藏' : '恢复';
    const reason = (n.payload?.reason as string) ?? (n.payload?.note as string) ?? '';
    const title = (n.payload?.title as string) ?? n.post_title ?? '你的内容';
    return {
      text: `你的文章「${title}」已被管理员${action}${reason ? `：${reason}` : ''}`,
      href: n.post_uuid ? `/post/${n.post_uuid}` : '/',
    };
  };

  if (!isAuthenticated || !isActiveMember) return null;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : void openList())}
        className="relative rounded-full p-2 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
        aria-label="通知"
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          {/* 遮罩 */}
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />

          <div className="absolute right-0 top-full z-50 mt-2 w-[22rem] overflow-hidden rounded-[1.125rem] border border-border bg-card shadow-apple">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <span className="text-sm font-semibold">通知</span>
              {unread > 0 && (
                <button
                  type="button"
                  onClick={() => void markAll()}
                  className="flex items-center gap-1 text-xs text-muted-foreground transition hover:text-primary"
                >
                  <CheckCheck size={13} />
                  全部已读
                </button>
              )}
            </div>

            <div className="max-h-96 overflow-y-auto">
              {loading ? (
                <p className="py-10 text-center text-sm text-muted-foreground">加载中…</p>
              ) : items.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">暂无通知</p>
              ) : (
                <ul className="divide-y divide-border">
                  {items.map((n) => {
                    const info = describe(n);
                    const isUnread = n.read_at === null;
                    return (
                      <li key={n.id}>
                        <Link
                          to={info.href}
                          onClick={() => {
                            if (isUnread) void api.notifications.markRead(n.id).catch(() => {});
                            setOpen(false);
                          }}
                          className={`block px-4 py-3 transition hover:bg-secondary ${
                            isUnread ? 'bg-primary/[0.04]' : ''
                          }`}
                        >
                          <p className={`text-sm leading-relaxed ${isUnread ? 'font-medium' : 'text-muted-foreground'}`}>
                            {info.text}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatDistanceToNow(new Date(n.created_at), {
                              addSuffix: true,
                              locale: zhCN,
                            })}
                          </p>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default NotificationBell;