/**
 * 后台（重写：邀请管理 + 成员管理）
 *
 * 两个 tab：
 * - 邀请：生成邀请码（明文只显示一次）、列表、撤销
 * - 成员：列表、暂停/移除/恢复、授予/撤销发布权
 *
 * 仅 manage_members 可用；服务端同样校验。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import ModerationPage from './AdminModeration';
import { api, ApiError, type ApiInvitation, type ApiMember } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import Navbar from '@/components/Navbar';

type Tab = 'invitations' | 'members' | 'moderation';

const statusBadge: Record<string, { label: string; className: string }> = {
  active: { label: '在册', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400' },
  suspended: { label: '已暂停', className: 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-400' },
  removed: { label: '已移除', className: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-400' },
  pending: { label: '待领取', className: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-400' },
  claimed: { label: '已领取', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400' },
  revoked: { label: '已撤销', className: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-400' },
  expired: { label: '已过期', className: 'bg-secondary text-muted-foreground' },
};

const AdminDashboard = () => {
  const { user, permissions, isAuthenticated, isLoading, hasPermission } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [tab, setTab] = useState<Tab>('invitations');
  const [invitations, setInvitations] = useState<ApiInvitation[]>([]);
  const [members, setMembers] = useState<ApiMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [inv, mem] = await Promise.all([
        api.invitations.list(),
        api.members.list(),
      ]);
      setInvitations(inv.items);
      setMembers(mem.items);
    } catch (err) {
      toast({
        title: '加载失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate('/login', { replace: true });
      return;
    }
    if (permissions.manageMembers) void loadAll();
  }, [isAuthenticated, isLoading, permissions.manageMembers, navigate, loadAll]);

  const createInvitation = async () => {
    setBusy('create');
    try {
      const created = await api.invitations.create({ expiresInDays: 7 });
      setNewCode(created.code);
      toast({ title: '邀请码已生成', description: '请立即复制，之后无法再次查看。' });
      await loadAll();
    } catch (err) {
      toast({
        title: '生成失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const copyCode = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: '已复制到剪贴板' });
    } catch {
      toast({ title: '复制失败', description: '请手动选中复制', variant: 'destructive' });
    }
  };

  const revokeInvitation = async (id: string) => {
    if (!window.confirm('确定撤销这张邀请码？撤销后无法再使用。')) return;
    setBusy(id);
    try {
      await api.invitations.revoke(id);
      toast({ title: '已撤销' });
      await loadAll();
    } catch (err) {
      toast({
        title: '撤销失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  
  /** 生成一次性密码重置码（R-05）：弹窗展示，只显示一次 */
  const createResetCode = async (memberId: string, name: string) => {
    if (!window.confirm(`为「${name}」生成密码重置码？重置码只显示这一次。`)) return;
    setBusy(memberId);
    try {
      const res = await api.passwordResets.createCode(memberId);
      window.prompt(
        `重置码已生成（24 小时内有效）。请立即复制发给「${name}」：`,
        res.code
      );
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : '生成失败', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };const setMemberStatus = async (id: string, status: 'active' | 'suspended' | 'removed') => {
    setBusy(id);
    try {
      await api.members.setStatus(id, status);
      toast({ title: '成员状态已更新' });
      await loadAll();
    } catch (err) {
      toast({
        title: '操作失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const togglePermission = async (member: ApiMember, code: 'publish_posts' | 'manage_members' | 'moderate_content') => {
    const has = member.permissions.includes(code);
    setBusy(member.id);
    try {
      if (has) await api.members.revoke(member.id, code);
      else await api.members.grant(member.id, code);
      toast({ title: has ? '已撤销权限' : '已授予权限' });
      await loadAll();
    } catch (err) {
      toast({
        title: '操作失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  if (isLoading) {
    return (
      <>
        <Navbar />
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </>
    );
  }

  if (!permissions.manageMembers) {
    return (
      <>
        <Navbar />
        <div className="mx-auto max-w-lg px-6 py-28 text-center">
          <AlertTriangle className="mx-auto mb-4 h-8 w-8 text-amber-500" />
          <h1 className="text-2xl font-semibold">没有管理权限</h1>
          <p className="mt-3 text-muted-foreground">此页面需要 manage_members 权限。</p>
          <Link to="/" className="mt-8 inline-block text-sm text-primary hover:underline">
            返回首页
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-5xl px-6 pb-24 pt-28 sm:px-8">
        <header className="mb-10">
          <h1 className="text-display">管理</h1>
          <p className="mt-2 text-muted-foreground">邀请新成员，管理成员状态与权限。</p>
        </header>

        {/* Tab */}
        <div className="mb-8 flex items-center gap-1 border-b border-border">
          {(
            [
              { key: 'invitations', label: '邀请', icon: <UserPlus size={15} /> },
              { key: 'members', label: '成员', icon: <Users size={15} /> },
              ...(hasPermission('moderateContent')
                ? [{ key: 'moderation' as const, label: '治理', icon: <ShieldAlert size={15} /> }]
                : []),
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm transition ${
                tab === item.key
                  ? 'border-primary font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
          <Link
            to="/admin/taxonomy"
            className="-mb-px ml-auto flex items-center gap-1.5 px-4 py-2.5 text-sm text-muted-foreground transition hover:text-foreground"
          >
            分类与标签
          </Link>
        </div>

        {loading ? (
          <div className="py-16 text-center">
            <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : tab === 'moderation' ? (
          <ModerationPage />
        ) : tab === 'invitations' ? (
          <>
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={createInvitation}
                disabled={busy === 'create'}
                className="flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
              >
                {busy === 'create' ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />}
                生成邀请码
              </button>
              <span className="text-xs text-muted-foreground">有效期 7 天，单次使用</span>
            </div>

            {newCode && (
              <div className="mb-8 rounded-xl border border-primary/30 bg-primary/5 p-4">
                <p className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                  <Check size={15} className="text-primary" />
                  新邀请码（仅显示一次，请立即复制）
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 overflow-x-auto rounded-lg bg-background px-3 py-2 font-mono text-xs">
                    {newCode}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyCode(newCode)}
                    className="flex shrink-0 items-center gap-1 rounded-full border border-border px-3 py-2 text-xs transition hover:bg-secondary"
                  >
                    <Copy size={13} /> 复制
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewCode(null)}
                    className="shrink-0 rounded-full px-3 py-2 text-xs text-muted-foreground transition hover:bg-secondary"
                  >
                    收起
                  </button>
                </div>
              </div>
            )}

            {invitations.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">还没有生成过邀请码。</p>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border">
                {invitations.map((inv) => {
                  const badge = statusBadge[inv.status] ?? statusBadge.expired;
                  const isPending = inv.status === 'pending';
                  return (
                    <div key={inv.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs ${badge.className}`}>
                        {badge.label}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {inv.claimed_by_username ? `由 ${inv.claimed_by_username} 领取` : inv.note || '—'}
                      </span>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {isPending
                          ? `${formatDistanceToNow(new Date(inv.expires_at), { addSuffix: true, locale: zhCN })}过期`
                          : formatDistanceToNow(new Date(inv.created_at), { addSuffix: true, locale: zhCN })}
                      </span>
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => revokeInvitation(inv.id)}
                          disabled={busy === inv.id}
                          className="rounded-full p-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                          aria-label="撤销邀请"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-3">
            {members.map((member) => {
              const badge = statusBadge[member.status ?? 'active'] ?? statusBadge.active;
              const isSelf = member.id === user?.id;
              return (
                <div
                  key={member.id}
                  className="rounded-xl border border-border p-4 transition hover:border-border/80"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold">
                      {(member.display_name || member.username).slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{member.display_name || member.username}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        @{member.username}
                        {member.joined_at && (
                          <>
                            <span className="mx-1.5 opacity-50">·</span>
                            {formatDistanceToNow(new Date(member.joined_at), {
                              addSuffix: true,
                              locale: zhCN,
                            })}加入
                          </>
                        )}
                      </p>
                    </div>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs ${badge.className}`}>
                      {badge.label}
                    </span>

                    {/* 权限开关 */}
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { code: 'publish_posts', label: '发布' },
                          { code: 'manage_members', label: '管成员' },
                          { code: 'moderate_content', label: '治理' },
                        ] as const
                      ).map((perm) => {
                        const active = member.permissions.includes(perm.code);
                        return (
                          <button
                            key={perm.code}
                            type="button"
                            disabled={busy === member.id}
                            onClick={() => togglePermission(member, perm.code)}
                            className={`rounded-full px-2.5 py-1 text-xs transition ${
                              active
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-secondary text-muted-foreground hover:text-foreground'
                            } disabled:opacity-50`}
                          >
                            {active && <Check size={11} className="mr-0.5 inline" />}
                            {perm.label}
                          </button>
                        );
                      })}

                      <select
                        value={member.status ?? 'active'}
                        disabled={busy === member.id || isSelf}
                        onChange={(e) =>
                          setMemberStatus(
                            member.id,
                            e.target.value as 'active' | 'suspended' | 'removed'
                          )
                        }
                        className="h-7 rounded-full border border-border bg-card px-2 text-xs outline-none disabled:opacity-50"
                        aria-label="成员状态"
                      >
                        <option value="active">在册</option>
                        <option value="suspended">暂停</option>
                        <option value="removed">移除</option>
                      </select>
                      <button
                        type="button"
                        disabled={busy === member.id || isSelf}
                        onClick={() => createResetCode(member.id, member.display_name || member.username)}
                        className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-40"
                        title="生成一次性密码重置码（24 小时有效）"
                      >
                        重置码
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
};

export default AdminDashboard;