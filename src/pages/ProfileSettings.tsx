/**
 * 账号设置页（新增：资料编辑 + 注销入口说明）
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, KeyRound, Loader2 } from 'lucide-react';
import ImageUploadButton from '@/components/ImageUploadButton';
import { useNavigate } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import Navbar from '@/components/Navbar';

const ProfileSettings = () => {
  const { user, refresh, isLoading } = useAuth();
  const { toast } = useToast();

  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);

  useEffect(() => {
    if (user) {
      setDisplayName(user.display_name ?? '');
      setAvatarUrl(user.avatar_url ?? '');
      setBio(user.bio ?? '');
    }
  }, [user]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.auth.updateProfile({
        displayName: displayName.trim() || undefined,
        avatarUrl: avatarUrl.trim() || null,
        bio: bio.trim() || null,
      });
      await refresh();
      toast({ title: '资料已保存' });
    } catch (err) {
      toast({
        title: '保存失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) return;
    setPwdSaving(true);
    try {
      await api.auth.changePassword({ currentPassword, newPassword });
      toast({ title: '密码已更新', description: '请使用新密码重新登录。' });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      window.location.href = '/login';
    } catch (err) {
      toast({
        title: '修改失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setPwdSaving(false);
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

  if (!user) {
    return (
      <>
        <Navbar />
        <div className="mx-auto max-w-lg px-6 py-28 text-center">
          <h1 className="text-2xl font-semibold">请先登录</h1>
          <Link to="/login" className="mt-6 inline-block text-sm text-primary hover:underline">
            前往登录
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-[38rem] px-6 pb-24 pt-28 sm:px-8">
        <Link
          to={`/profile/${user.id}`}
          className="mb-10 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft size={15} /> 返回主页
        </Link>

        <h1 className="text-display">账号设置</h1>
        <p className="mt-2 text-muted-foreground">
          用户名 <code className="rounded bg-secondary px-1.5 py-0.5 text-sm">@{user.username}</code>
          创建后不可修改，仅可编辑下方展示信息。
        </p>

        <form onSubmit={handleSubmit} className="mt-10 space-y-6">
          <div>
            <label htmlFor="displayName" className="mb-2 block text-sm font-medium">
              显示昵称
            </label>
            <input
              id="displayName"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value.slice(0, 40))}
              maxLength={40}
              placeholder={user.username}
              className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <p className="mt-1.5 text-xs text-muted-foreground">显示在文章与评论署名上</p>
          </div>

          <div>
            <label htmlFor="avatarUrl" className="mb-2 block text-sm font-medium">
              头像地址
            </label>
            <input
              id="avatarUrl"
              type="url"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value.slice(0, 500))}
              maxLength={500}
              placeholder="https://…/avatar.jpg"
              className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <div className="mt-2 flex items-center gap-2">
              <ImageUploadButton label="上传头像" onUploaded={setAvatarUrl} />
              <span className="text-xs text-muted-foreground">或直接填图片地址</span>
            </div>
          </div>

          <div>
            <label htmlFor="bio" className="mb-2 block text-sm font-medium">
              个人简介
            </label>
            <textarea
              id="bio"
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 500))}
              maxLength={500}
              rows={4}
              placeholder="介绍一下你自己"
              className="w-full resize-y rounded-xl border border-input bg-card p-4 text-[15px] leading-relaxed outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <p className="mt-1.5 text-xs text-muted-foreground">{bio.length} / 500</p>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-[15px] font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
            保存资料
          </button>
        </form>

        <hr className="my-12 border-border" />

        {/* 修改密码 */}
        <section>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <KeyRound size={17} className="text-muted-foreground" />
            修改密码
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            修改后需要重新登录（当前所有设备上的登录状态将失效）。
          </p>

          <form onSubmit={handleChangePassword} className="mt-6 space-y-4">
            <div>
              <label htmlFor="currentPassword" className="mb-2 block text-sm font-medium">
                当前密码
              </label>
              <input
                id="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
            </div>
            <div>
              <label htmlFor="newPassword" className="mb-2 block text-sm font-medium">
                新密码
              </label>
              <input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="至少 8 位，含字母和数字"
                className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
            </div>
            <div>
              <label htmlFor="confirmNewPassword" className="mb-2 block text-sm font-medium">
                确认新密码
              </label>
              <input
                id="confirmNewPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="h-12 w-full rounded-xl border border-input bg-card px-4 text-[15px] outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
              {confirmPassword && confirmPassword !== newPassword && (
                <p className="mt-1.5 text-xs text-destructive">两次输入不一致</p>
              )}
            </div>

            <button
              type="submit"
              disabled={
                pwdSaving ||
                !currentPassword ||
                newPassword.length < 8 ||
                newPassword !== confirmPassword
              }
              className="flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-[15px] font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              {pwdSaving ? <Loader2 size={16} className="animate-spin" /> : null}
              更新密码
            </button>
          </form>
        </section>

        <hr className="my-12 border-border" />

        <section>
          <h2 className="text-lg font-semibold">导出数据</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            把你的全部文章（不含回收站）导出为一个 zip 压缩包，每篇一个 Markdown 文件。
          </p>
          <button
            type="button"
            onClick={() => api.myPosts.exportAll()}
            className="mt-5 rounded-full border border-border px-6 py-3 text-[15px] transition hover:bg-secondary"
          >
            导出全部文章
          </button>
        </section>

        <hr className="my-12 border-border" />

        <section>
          <h2 className="text-lg font-semibold">注销账号</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            注销有 7 天冷静期，到期后账号将被删除或匿名化（可选择）。期间可随时用密码撤销。
          </p>
          <button
            type="button"
            onClick={() => navigate('/delete-account')}
            className="mt-5 rounded-full border border-destructive/40 px-6 py-3 text-[15px] text-destructive transition hover:bg-destructive/5"
          >
            申请注销账号
          </button>
        </section>
      </main>
    </>
  );
};

export default ProfileSettings;