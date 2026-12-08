/**
 * 重置密码页（R-05）：凭管理员发放的一次性重置码 + 邮箱设置新密码
 */
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { KeyRound, Loader2 } from 'lucide-react';

import { api, ApiError } from '@/lib/api';
import Navbar from '@/components/Navbar';
import { useToast } from '@/hooks/use-toast';

const ResetPassword: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strengthOk = newPassword.length >= 8 && /[A-Za-z]/.test(newPassword) && /\d/.test(newPassword);
  const canSubmit =
    email.includes('@') && code.trim().length >= 8 && strengthOk && newPassword === confirm && !submitting;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.passwordResets.reset({
        email: email.trim(),
        code: code.trim(),
        newPassword,
      });
      toast({ title: '密码已重置', description: '请使用新密码登录。' });
      navigate('/login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '重置失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-6 pb-16 pt-28">
        <div className="w-full max-w-md">
          <div className="mb-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary">
              <KeyRound size={22} className="text-muted-foreground" />
            </div>
            <h1 className="text-display">重置密码</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              联系成员管理员获取重置码，24 小时内有效。
            </p>
          </div>

          <form onSubmit={submit} className="space-y-4 rounded-[1.5rem] border border-border bg-card p-8">
            <div>
              <label htmlFor="reset-email" className="mb-1.5 block text-sm font-medium">
                注册邮箱
              </label>
              <input
                id="reset-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
            </div>

            <div>
              <label htmlFor="reset-code" className="mb-1.5 block text-sm font-medium">
                重置码
              </label>
              <input
                id="reset-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                placeholder="管理员提供的一次性重置码"
                className="w-full rounded-xl border border-input bg-background px-4 py-3 font-mono text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
            </div>

            <div>
              <label htmlFor="reset-pass" className="mb-1.5 block text-sm font-medium">
                新密码
              </label>
              <input
                id="reset-pass"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                autoComplete="new-password"
                className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
              {newPassword && !strengthOk && (
                <p className="mt-1.5 text-xs text-muted-foreground">至少 8 位，须包含字母和数字</p>
              )}
            </div>

            <div>
              <label htmlFor="reset-confirm" className="mb-1.5 block text-sm font-medium">
                确认新密码
              </label>
              <input
                id="reset-confirm"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                autoComplete="new-password"
                className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
              {confirm && newPassword !== confirm && (
                <p className="mt-1.5 text-xs text-destructive">两次输入不一致</p>
              )}
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <button
              type="submit"
              disabled={!canSubmit}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 size={15} className="animate-spin" />}
              重置密码
            </button>

            <p className="text-center text-sm text-muted-foreground">
              想起密码了？
              <Link to="/login" className="ml-1 text-primary hover:underline">
                返回登录
              </Link>
            </p>
          </form>
        </div>
      </main>
    </div>
  );
};

export default ResetPassword;