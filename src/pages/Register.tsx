/**
 * 注册页（邀请码 + 邮箱 + 密码 + 自我介绍 + 规则确认）
 *
 * 流程（2026-12-09 评审 D-06，共 3 步）：
 * 1. 输入邀请码 → 实时校验（/invitations/verify，不消费）
 * 2. 通过后填写邮箱 / 用户名 / 密码
 * 3. 一句话自我介绍 + 社区规则确认（规则未勾选不能提交）
 * 4. 提交 → 后端在单事务内消费邀请 + 建账号 + 建成员 + 授予 publish_posts；
 *    成功后用 /auth/me/profile 写入自我介绍（bio）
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
/** 注册分步（D-06）：1 基本信息 → 2 自我介绍与规则确认 */
type Step = 1 | 2;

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

  /** D-06 第 2 步：一句话自我介绍 + 规则确认 */
  const [step, setStep] = useState<Step>(1);
  const [bio, setBio] = useState('');
  const [rulesAccepted, setRulesAccepted] = useState(false);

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
  /** 第 1 步就绪：基本信息全部合法 */
  const step1Ready =
    codeState === 'valid' &&
    email.trim().length > 3 &&
    username.trim().length >= 2 &&
    password.length >= 8 &&
    !passwordError &&
    !confirmError &&
    confirm === password;
  /** 第 2 步就绪：规则已确认（自我介绍可选） */
  const step2Ready = rulesAccepted;
  const canSubmit = step === 2 && step1Ready && step2Ready;

  const goStep2 = () => {
    if (!step1Ready) return;
    setFormError(null);
    setStep(2);
  };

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
        // D-06：自我介绍写入个人资料（失败不阻塞注册，可在设置里补）
        const bioText = bio.trim();
        if (bioText) {
          try {
            await api.auth.updateProfile({ bio: bioText });
          } catch {
            /* bio 写入失败不阻塞进入 */
          }
        }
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
    [canSubmit, code, email, password, username, bio, register, navigate, toast]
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

        {/* 步骤条（D-06） */}
        <div className="mt-8 flex items-center gap-2" aria-hidden>
          {[1, 2].map((s) => (
            <span
              key={s}
              className={`h-1 flex-1 rounded-full transition ${
                step >= s ? 'bg-primary' : 'bg-secondary'
              }`}
            />
          ))}
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          第 {step} 步 / 共 2 步 · {step === 1 ? '基本信息' : '自我介绍与规则'}
        </p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-4" noValidate>
          {step === 1 ? (
            <>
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

          <button
            type="button"
            onClick={goStep2}
            disabled={!step1Ready}
            className="group mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            下一步
            <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
          </button>
            </>
          ) : (
            <>
          {/* D-06 第 2 步：一句话自我介绍 */}
          <div>
            <label htmlFor="bio" className="mb-1.5 block text-sm font-medium">
              一句话自我介绍{' '}
              <span className="font-normal text-muted-foreground">（可选）</span>
            </label>
            <textarea
              id="bio"
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 200))}
              rows={3}
              maxLength={200}
              placeholder="例如：喜欢写字和徒步，最近在学 Python。"
              className="w-full resize-y rounded-xl border border-input bg-card p-3 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <p className="mt-1.5 text-xs text-muted-foreground">
              会显示在你的个人主页，之后可以在设置里改。
            </p>
          </div>

          {/* D-06 第 2 步：社区规则确认（未确认不能提交） */}
          <div className="rounded-xl border border-input bg-card p-4">
            <p className="text-sm font-medium">先看一遍社区规则</p>
            <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-muted-foreground">
              <li><b className="text-foreground">1. 文章不出圈子。</b>已发布内容仅成员可见，请不要外传。</li>
              <li><b className="text-foreground">2. 慢慢写，认真读。</b>不做点赞和排名，写完欢迎贴出来。</li>
              <li><b className="text-foreground">3. 认真评论。</b>讨论请友善，至少 10 个字。</li>
              <li><b className="text-foreground">4. 尊重原创。</b>引用请注明来源，转载需授权。</li>
            </ul>
            <label className="mt-3 flex items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={rulesAccepted}
                onChange={(e) => setRulesAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[hsl(213_90%_52%)]"
              />
              <span>我已读完并同意遵守以上规则。</span>
            </label>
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
            </>
          )}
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