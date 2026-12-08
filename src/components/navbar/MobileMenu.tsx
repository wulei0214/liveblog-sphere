/**
 * 移动端菜单（Apple 风重写）
 *
 * 极简列表：大字号条目、单色图标、底部账号区。
 */
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, LogOut, Menu, PenLine, Settings, UserCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

interface MobileMenuProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

const MobileMenu: React.FC<MobileMenuProps> = ({ open, onOpenChange }) => {
  const { user, logout, isAuthenticated, isAdminUser, permissions } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = async () => {
    await logout();
    onOpenChange(false);
    navigate('/');
  };

  const close = () => onOpenChange(false);

  const links = [
    { name: '首页', path: '/', icon: Home, show: true },
    { name: '写文章', path: '/create', icon: PenLine, show: isAuthenticated && permissions.publishPosts },
    { name: '管理后台', path: '/admin', icon: Settings, show: isAdminUser },
    { name: '个人主页', path: user ? `/profile/${user.id}` : '/login', icon: UserCircle, show: isAuthenticated },
  ].filter((link) => link.show);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="打开菜单">
          <Menu className="h-5 w-5" />
        </Button>
      </SheetTrigger>

      <SheetContent side="left" className="w-[19rem] p-0">
        <SheetHeader className="border-b border-border px-6 py-5">
          <SheetTitle className="text-left text-base font-semibold">
            知识分享
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
              邀请制内容社区
            </span>
          </SheetTitle>
        </SheetHeader>

        <nav className="flex flex-col px-3 py-4">
          {links.map((link) => {
            const Icon = link.icon;
            const active = location.pathname === link.path;
            return (
              <Link
                key={link.path}
                to={link.path}
                onClick={close}
                className={`flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] transition ${
                  active
                    ? 'bg-secondary font-medium text-foreground'
                    : 'text-foreground/80 hover:bg-secondary hover:text-foreground'
                }`}
              >
                <Icon size={18} className={active ? 'text-primary' : 'text-muted-foreground'} />
                {link.name}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto border-t border-border px-3 py-4">
          {isAuthenticated && user ? (
            <>
              <div className="flex items-center gap-3 px-3 py-2">
                {user.avatar_url ? (
                  <img src={user.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover" />
                ) : (
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-sm font-semibold">
                    {(user.display_name || user.username).slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {user.display_name || user.username}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">@{user.username}</p>
                </div>
              </div>

              <Link
                to="/profile-settings"
                onClick={close}
                className="mt-1 flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] text-foreground/80 transition hover:bg-secondary"
              >
                <Settings size={18} className="text-muted-foreground" />
                账号设置
              </Link>

              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] text-destructive transition hover:bg-destructive/5"
              >
                <LogOut size={18} />
                退出登录
              </button>
            </>
          ) : (
            <div className="space-y-2 px-3 py-2">
              <Link
                to="/login"
                onClick={close}
                className="flex h-11 items-center justify-center rounded-full bg-primary text-sm font-medium text-primary-foreground"
              >
                登录
              </Link>
              <Link
                to="/register"
                onClick={close}
                className="flex h-11 items-center justify-center rounded-full border border-border text-sm font-medium"
              >
                用邀请码加入
              </Link>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default MobileMenu;