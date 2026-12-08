/**
 * 注销账号页（R-07）
 *
 * 流程：说明 → 选模式（删除内容/保留并匿名）→ 输入用户名与密码确认 → 提交
 * 提交后进入 7 天冷静期，可在账号设置页随时撤销。
 */
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';

import { api, ApiError } from '@/lib/api';
import Navbar from '@/components/Navbar';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';

type DeletionMode = 'delete_content' | 'keep_anonymized';

interface DeletionState {
  requestedAt: string;
  scheduledAt: string;
  mode: DeletionMode;
}

const DeleteAccount: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();

  const [existing, setExisting] = useState<DeletionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<DeletionMode>('delete_content');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelPassword, setCancelPassword] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const loadStatus = async () => {
    try {
      const res = await api.accountDeletion.status();
      setExisting(res.deletion);
    } catch {
      /* 忽略 */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canSubmit =
    username.trim().length > 0 &&
    password.length >= 8 &&
    username.trim().toLowerCase() === (user?.username ?? '').toLowerCase() &&
    !submitting;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.accountDeletion.request({
        password,
        username: username.trim(),
        mode,
      });
      toast({
        title: '注销申请已提交',
        description: `冷静期至 ${new Date(res.scheduledAt).toLocaleDateString('zh-CN')}。`,
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!cancelPassword) return;
    setCancelling(true);
    try {
      await api.accountDeletion.cancel({ password: cancelPassword });
      toast({ title: '已撤销注销申请' });
      setCancelPassword('');
      await loadStatus();
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : '撤销失败', variant: 'destructive' });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="mx-auto w-full max-w-2xl px-6 pb-24 pt-28">
        <h1 className="text-display">注销账号</h1>
        <p className="mt-3 text-muted-foreground">此操作不可逆，请仔细阅读以下说明。</p>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="animate-spin text-muted-foreground" size={24} />
          </div>
        ) : existing ? (
          /* 已有申请：显示状态 + 撤销 */
          <div className="mt-10 rounded-[1.5rem] border border-amber-300 bg-amber-50 p-8 dark:border-amber-800 dark:bg-amber-950/40">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-amber-800 dark:text-amber-300">
              <AlertTriangle size={18} />
              你已申请注销
            </h2>
            <dl className="mt-5 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">申请时间</dt>
                <dd>{new Date(existing.requestedAt).toLocaleString('zh-CN')}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">执行时间</dt>
                <dd>{new Date(existing.scheduledAt).toLocaleString('zh-CN')}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">处理方式</dt>
                <dd>{existing.mode === 'delete_content' ? '删除全部内容' : '保留文章并匿名'}</dd>
              </div>
            </dl>
            <div className="mt-8 border-t border-amber-300 pt-6 dark:border-amber-800">
              <p className="text-sm text-muted-foreground">
                改变主意了？输入密码撤销申请，账号恢复原状。
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  type="password"
                  value={cancelPassword}
                  onChange={(e) => setCancelPassword(e.target.value)}
                  placeholder="输入密码确认撤销"
                  autoComplete="current-password"
                  className="flex-1 rounded-xl border border-input bg-card px-4 py-2.5 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
                />
                <button
                  type="button"
                  onClick={() => void cancel()}
                  disabled={!cancelPassword || cancelling}
                  className="rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
                >
                  {cancelling ? <Loader2 size={14} className="animate-spin" /> : '撤销申请'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* 说明 */}
            <div className="mt-10 space-y-3 rounded-[1.5rem] border border-border bg-card p-8 text-sm leading-relaxed">
              <p className="font-medium">注销意味着：</p>
              <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
                <li>有 7 天冷静期，期间可随时撤销；到期后立即执行，不可恢复</li>
                <li>你会被移出成员名单，无法再登录、评论或收藏</li>
                <li>昵称显示为「已注销用户」，用户名被释放</li>
                <li>管理员无法为你恢复数据，建议先导出</li>
              </ul>
              <button
                type="button"
                onClick={() => api.myPosts.exportAll()}
                className="inline-flex items-center gap-1.5 text-primary hover:underline"
              >
                <Download size={14} />
                先导出我的文章
              </button>
            </div>

            {/* 模式选择 */}
            <form onSubmit={submit} className="mt-8 space-y-6 rounded-[1.5rem] border border-border bg-card p-8">
              <fieldset>
                <legend className="mb-3 text-sm font-medium">如何处理你的内容？</legend>
                <div className="space-y-2">
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                      mode === 'delete_content' ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-secondary'
                    }`}
                  >
                    <input
                      type="radio"
                      name="mode"
                      checked={mode === 'delete_content'}
                      onChange={() => setMode('delete_content')}
                      className="mt-1 accent-[hsl(var(--primary))]"
                    />
                    <span>
                      <span className="block text-sm font-medium">删除全部内容</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        你的文章与评论将被彻底删除，他人的回复一并消失。
                      </span>
                    </span>
                  </label>
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                      mode === 'keep_anonymized' ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-secondary'
                    }`}
                  >
                    <input
                      type="radio"
                      name="mode"
                      checked={mode === 'keep_anonymized'}
                      onChange={() => setMode('keep_anonymized')}
                      className="mt-1 accent-[hsl(var(--primary))]"
                    />
                    <span>
                      <span className="block text-sm font-medium">保留文章并匿名</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        文章保留，署名改为「已注销用户」，不再关联你的身份。
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="del-username" className="mb-1.5 block text-sm font-medium">
                    输入你的用户名确认
                  </label>
                  <input
                    id="del-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={user?.username ?? ''}
                    className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
                  />
                </div>
                <div>
                  <label htmlFor="del-password" className="mb-1.5 block text-sm font-medium">
                    输入密码确认
                  </label>
                  <input
                    id="del-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
                  />
                </div>
              </div>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <button
                type="submit"
                disabled={!canSubmit}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-destructive px-5 py-3 text-sm font-medium text-destructive-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting && <Loader2 size={15} className="animate-spin" />}
                申请注销（7 天后执行）
              </button>
            </form>
          </>
        )}

        <p className="mt-8 text-center">
          <button
            type="button"
            onClick={() => navigate('/profile-settings')}
            className="text-sm text-muted-foreground transition hover:text-primary"
          >
            返回账号设置
          </button>
        </p>
      </main>
    </div>
  );
};

export default DeleteAccount;