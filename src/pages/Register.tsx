/**
 * 注册页（邀请码 + 邮箱 + 密码）
 *
 * 流程：
 * 1. 输入邀请码 → 实时校验（/invitations/verify，不消费）
 * 2. 通过后填写邮箱 / 用户名 / 密码
 * 3. 提交 → 后端在单事务内消费邀请 + 建账号 + 建成员 + 授予 publish_posts
 *
 * 校验规则与后端一致，前端只做提前反馈，最终以后端为准。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import { ArrowRight, Check, Loader2, X } from 'lucide-react';

type VerifyState = 'idle' | 'checking' | 'valid' | 'invalid';

const passwordHint = (value: string): string | null => {
  if (value.length < 8) return '至少 8 位';
  if (!/[A-Za-z]/.test(value)) return '需包含字母';
  if (!/\d/.test(value)) return '需包含数字';
  return null;
};

const Register = () => {
  const { register, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [code, setCode] = useState('');
  const [codeState, setCodeState] = useState<VerifyState>('idle');
  const [codeReason, setCodeReason] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthenticated) navigate('/', { replace: true });
  }, [isAuthenticated, navigate]);

  /** 邀请码校验（防抖 500ms） */
  useEffect(() => {
    const trimmed = code.trim();
    if (trimmed.length < 8) {
      setCodeState('idle');
      setCodeReason(null);
      return;
    }
    setCodeState('checking');
    const timer = setTimeout(async () => {
      try {
        const res = await api.invitations.verify(trimmed);
        if (res.valid) {
          setCodeState('valid');
          setCodeReason(null);
        } else {
          setCodeState('invalid');
          setCodeReason(
            res.reason === 'used'
              ? '该邀请码已被使用'
              : res.reason === 'expired'
                ? '该邀请码已过期'
                : res.reason === 'revoked'
                  ? '该邀请码已被撤销'
                  : '邀请码无效'
          );
        }
      } catch {
        setCodeState('invalid');
        setCodeReason('校验失败，请稍后重试');
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [code]);

  const passwordError = password ? passwordHint(password) : null;
  const confirmError = confirm && confirm !== password ? '两次输入不一致' : null;
  const canSubmit =
    codeState === 'valid' &&
    email.trim().length > 3 &&
    username.trim().length >= 2 &&
    password.length >= 8 &&
    !passwordError &&
    !confirmError &&
    confirm === password;

  const handleSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!canSubmit) return;
      setFormError(null);
      setSubmitting(true);
      try {
        await register({
          code: code.trim(),
          email: email.trim(),
          password,
          username: username.trim(),
        });
        toast({ title: '欢迎加入', description: '你已成为社区成员，可以开始写文章了。' });
        navigate('/', { replace: true });
      } catch (err) {
        const message = err instanceof Error ? err.message : '注册失败';
        setFormError(message);
        if (err instanceof ApiError && err.code.startsWith('invitation')) {
          setCodeState('invalid');
          setCodeReason(message);
        }
      } finally {
        setSubmitting(false);
      }
    },
    [canSubmit, code, email, password, username, register, navigate, toast]
  );

  const codeIcon =
    codeState === 'checking' ? (
      <Loader2 size={15} className="animate-spin text-muted-foreground" />
    ) : codeState === 'valid' ? (
      <Check size={15} className="text-emerald-600" />
    ) : codeState === 'invalid' ? (
      <X size={15} className="text-destructive" />
    ) : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-16">
      <div className="w-full max-w-[24rem] animate-rise">
        <h1 className="text-center text-[2rem] font-semibold tracking-tight">加入社区</h1>
        <p className="mt-2 text-center text-sm text-muted-foreground">
          需要有效的邀请码。加入后即可发布文章。
        </p>

        <form onSubmit={handleSubmit} className="mt-10 space-y-4" noValidate>
          {/* 邀请码 */}
          <div>
            <label htmlFor="code" className="mb-1.5 block text-sm font-medium">
              邀请码
            </label>
            <div className="relative">
              <input
                id="code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className="h-12 w-full rounded-xl border border-input bg-card px-4 pr-10 font-mono text-[13px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
                placeholder="粘贴管理员发给你的邀请码"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2">{codeIcon}</span>
            </div>
            {codeReason && <p className="mt-1.5 text-xs text-destructive">{codeReason}</p>}
            {codeState === 'valid' && (
              <p className="mt-1.5 text-xs text-emerald-600">邀请码有效</p>
            )}
          </div>

          <div>
            <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
              邮箱
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="username" className="mb-1.5 block text-sm font-medium">
              用户名
            </label>
            <input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              placeholder="2–32 位字母、数字、下划线"
            />
            <p className="mt-1.5 text-xs text-muted-foreground">
              用户名创建后不可修改，将出现在你的文章署名上。
            </p>
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-sm font-medium">
              密码
            </label>
            <input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              placeholder="至少 8 位，含字母和数字"
            />
            {passwordError && <p className="mt-1.5 text-xs text-destructive">{passwordError}</p>}
          </div>

          <div>
            <label htmlFor="confirm" className="mb-1.5 block text-sm font-medium">
              确认密码
            </label>
            <input
              id="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              placeholder="再输入一次"
            />
            {confirmError && <p className="mt-1.5 text-xs text-destructive">{confirmError}</p>}
          </div>

          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={!canSubmit || submitting}
            className="group mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? <Loader2 size={17} className="animate-spin" /> : '创建账号'}
            {!submitting && <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />}
          </button>
        </form>

        <p className="mt-8 text-center text-sm text-muted-foreground">
          已有账号？
          <Link to="/login" className="ml-1 text-primary hover:underline">
            直接登录
          </Link>
        </p>
      </div>
    </main>
  );
};

export default Register;