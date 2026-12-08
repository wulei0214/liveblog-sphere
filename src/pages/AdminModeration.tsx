/**
 * 管理后台——治理（R-01/R-03）：处理举报、已隐藏内容、申诉
 *
 * 三个区块按标签切换：待处理举报 / 已隐藏内容 / 申诉
 * 所有处理操作必须填原因（ReasonDialog ≥5 字）。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { EyeOff, Eye, CheckCircle2, MessageSquareWarning, Loader2, ShieldAlert } from 'lucide-react';

import { api, ApiError, type AdminReportGroup, type HiddenItem, type ApiAppeal } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import ReasonDialog from '@/components/ReasonDialog';
import StatusBadge from '@/components/StatusBadge';
import EmptyState from '@/components/EmptyState';
import ErrorState from '@/components/ErrorState';

type Tab = 'reports' | 'hidden' | 'appeals';

const ModerationPage: React.FC = () => {
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<Tab>('reports');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<AdminReportGroup[]>([]);
  const [hidden, setHidden] = useState<HiddenItem[]>([]);
  const [appeals, setAppeals] = useState<ApiAppeal[]>([]);

  // 操作弹窗状态
  const [hideTarget, setHideTarget] = useState<{ type: 'post' | 'comment'; id: string; title: string } | null>(null);
  const [dismissTarget, setDismissTarget] = useState<{ reportId: string; title: string } | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<{ type: 'post' | 'comment'; id: string; title: string } | null>(null);
  const [appealTarget, setAppealTarget] = useState<{ id: string; approved: boolean; title: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const canModerate = hasPermission('moderateContent');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [r, h, a] = await Promise.all([
        api.reports.adminList(),
        api.reports.hidden(100),
        api.appeals.adminList(),
      ]);
      setReports(r.items);
      setHidden(h.items);
      setAppeals(a.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canModerate) void load();
    else setLoading(false);
  }, [canModerate, load]);

  const doHide = async (reason: string) => {
    if (!hideTarget) return;
    setBusy(true);
    try {
      await api.reports.hide({ targetType: hideTarget.type, targetId: hideTarget.id, reason });
      toast({ title: '内容已隐藏', description: '作者会收到通知与原因。' });
      await load();
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : '操作失败', variant: 'destructive' });
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const doRestore = async (reason: string) => {
    if (!restoreTarget) return;
    setBusy(true);
    try {
      await api.reports.restore({ targetType: restoreTarget.type, targetId: restoreTarget.id, note: reason });
      toast({ title: '内容已恢复' });
      await load();
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : '操作失败', variant: 'destructive' });
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const doDismiss = async (note: string) => {
    if (!dismissTarget) return;
    setBusy(true);
    try {
      await api.reports.dismiss(dismissTarget.reportId, note);
      toast({ title: '已标记不予处理' });
      await load();
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : '操作失败', variant: 'destructive' });
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const doResolveAppeal = async (note: string) => {
    if (!appealTarget) return;
    setBusy(true);
    try {
      await api.appeals.resolve(appealTarget.id, { approved: appealTarget.approved, note });
      toast({
        title: appealTarget.approved ? '申诉已通过，文章已恢复' : '申诉已驳回',
        description: '作者会收到通知。',
      });
      await load();
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : '操作失败', variant: 'destructive' });
      throw err;
    } finally {
      setBusy(false);
    }
  };

  if (!canModerate) {
    return (
      <div className="rounded-2xl border border-border bg-card p-10 text-center">
        <ShieldAlert className="mx-auto mb-4 text-muted-foreground" size={32} />
        <p className="text-sm text-muted-foreground">你没有内容治理权限。</p>
      </div>
    );
  }

  const tabs: Array<{ key: Tab; label: string; count: number }> = [
    { key: 'reports', label: '待处理举报', count: reports.length },
    { key: 'hidden', label: '已隐藏内容', count: hidden.length },
    { key: 'appeals', label: '申诉', count: appeals.filter((a) => a.status === 'pending').length },
  ];

  return (
    <div className="space-y-6">
      {/* 标签切换 */}
      <div className="flex gap-1 rounded-full bg-secondary p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition ${
              tab === t.key ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
            {t.count > 0 && (
              <span className="rounded-full bg-primary px-1.5 py-0.5 text-xs text-primary-foreground">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="animate-spin text-muted-foreground" size={24} />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : (
        <>
          {/* 待处理举报 */}
          {tab === 'reports' && (
            reports.length === 0 ? (
              <EmptyState title="没有待处理的举报" description="处理得很及时。" />
            ) : (
              <ul className="space-y-3">
                {reports.map((g) => (
                  <li key={`${g.targetType}-${g.targetId}`} className="rounded-2xl border border-border bg-card p-5">
                    <div className="mb-3 flex items-center gap-2">
                      <StatusBadge kind="report" value="pending" />
                      <span className="text-xs text-muted-foreground">
                        {g.targetType === 'post' ? '文章' : '评论'} · {g.reportCount} 人举报
                      </span>
                    </div>
                    <p className="mb-1 text-sm font-medium">
                      {g.target?.title ?? (g.target?.content ? `「${g.target.content.slice(0, 40)}…」` : '（内容已不存在）')}
                    </p>
                    {g.target?.content && (
                      <p className="mb-3 line-clamp-2 text-sm text-muted-foreground">{g.target.content}</p>
                    )}
                    <div className="mb-4 space-y-1 rounded-xl bg-secondary p-3 text-sm">
                      {g.reasons.map((reason, i) => (
                        <p key={i}>
                          <span className="font-medium">{reasonLabel(reason)}</span>
                          {g.details[i] && <span className="text-muted-foreground">：{g.details[i]}</span>}
                          {g.reporters[i] && <span className="text-xs text-muted-foreground">（{g.reporters[i]}）</span>}
                        </p>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setHideTarget({ type: g.targetType, id: g.targetId, title: g.target?.title ?? '该内容' })}
                        className="inline-flex items-center gap-1.5 rounded-full bg-destructive px-4 py-2 text-xs font-medium text-destructive-foreground transition hover:opacity-90"
                      >
                        <EyeOff size={13} />
                        隐藏内容
                      </button>
                      {g.target?.hiddenAt ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-4 py-2 text-xs text-muted-foreground">
                          已被隐藏
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setDismissTarget({ reportId: g.reportIds[0], title: g.target?.title ?? '该内容' })}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs transition hover:bg-secondary"
                      >
                        <CheckCircle2 size={13} />
                        不予处理
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          )}

          {/* 已隐藏内容 */}
          {tab === 'hidden' && (
            hidden.length === 0 ? (
              <EmptyState title="没有已隐藏的内容" />
            ) : (
              <ul className="space-y-3">
                {hidden.map((h) => (
                  <li key={`${h.targetType}-${h.targetId}`} className="rounded-2xl border border-border bg-card p-5">
                    <div className="mb-2 flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-400">
                        <EyeOff size={12} />
                        已隐藏
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {h.targetType === 'post' ? '文章' : '评论'} · 作者 {h.authorUsername}
                      </span>
                    </div>
                    <p className="mb-1 text-sm font-medium">
                      {h.title ?? (h.content ? `「${h.content.slice(0, 40)}…」` : '—')}
                    </p>
                    <p className="mb-4 text-sm text-muted-foreground">隐藏原因：{h.hiddenReason}</p>
                    <button
                      type="button"
                      onClick={() => setRestoreTarget({ type: h.targetType, id: h.targetId, title: h.title ?? '该内容' })}
                      className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90"
                    >
                      <Eye size={13} />
                      恢复
                    </button>
                  </li>
                ))}
              </ul>
            )
          )}

          {/* 申诉 */}
          {tab === 'appeals' && (
            appeals.filter((a) => a.status === 'pending').length === 0 ? (
              <EmptyState title="没有待处理的申诉" />
            ) : (
              <ul className="space-y-3">
                {appeals.filter((a) => a.status === 'pending').map((a) => (
                  <li key={a.id} className="rounded-2xl border border-border bg-card p-5">
                    <div className="mb-2 flex items-center gap-2">
                      <StatusBadge kind="appeal" value="pending" />
                      <span className="text-xs text-muted-foreground">申请人 {a.appellant_username}</span>
                    </div>
                    <p className="mb-1 text-sm font-medium">{a.post_title}</p>
                    <p className="mb-4 rounded-xl bg-secondary p-3 text-sm">{a.reason}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setAppealTarget({ id: a.id, approved: true, title: a.post_title ?? '' })}
                        className="rounded-full bg-primary px-4 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90"
                      >
                        通过并恢复
                      </button>
                      <button
                        type="button"
                        onClick={() => setAppealTarget({ id: a.id, approved: false, title: a.post_title ?? '' })}
                        className="rounded-full border border-border px-4 py-2 text-xs transition hover:bg-secondary"
                      >
                        驳回
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          )}
        </>
      )}

      {/* 弹窗 */}
      <ReasonDialog
        open={hideTarget !== null}
        onOpenChange={(o) => !o && setHideTarget(null)}
        title="隐藏内容"
        description={`隐藏「${hideTarget?.title ?? ''}」。作者会收到通知并能看到原因。`}
        submitLabel="确认隐藏"
        destructive
        onSubmit={doHide}
      />
      <ReasonDialog
        open={dismissTarget !== null}
        onOpenChange={(o) => !o && setDismissTarget(null)}
        title="不予处理"
        description={`对「${dismissTarget?.title ?? ''}」的举报不予处理，请说明理由。`}
        submitLabel="确认不予处理"
        onSubmit={doDismiss}
      />
      <ReasonDialog
        open={restoreTarget !== null}
        onOpenChange={(o) => !o && setRestoreTarget(null)}
        title="恢复内容"
        description={`恢复「${restoreTarget?.title ?? ''}」，作者会收到通知。`}
        submitLabel="确认恢复"
        onSubmit={doRestore}
      />
      <ReasonDialog
        open={appealTarget !== null}
        onOpenChange={(o) => !o && setAppealTarget(null)}
        title={appealTarget?.approved ? '通过申诉' : '驳回申诉'}
        description={
          appealTarget?.approved
            ? `通过「${appealTarget?.title ?? ''}」的申诉后文章将自动恢复。`
            : `驳回「${appealTarget?.title ?? ''}」的申诉，请说明理由。`
        }
        submitLabel={appealTarget?.approved ? '确认通过' : '确认驳回'}
        onSubmit={doResolveAppeal}
      />

    </div>
  );
};

function reasonLabel(reason: string): string {
  const map: Record<string, string> = {
    spam: '垃圾广告',
    abuse: '人身攻击',
    illegal: '违法违规',
    privacy: '泄露隐私',
    off_topic: '与社区无关',
    other: '其他',
  };
  return map[reason] ?? reason;
}

export default ModerationPage;