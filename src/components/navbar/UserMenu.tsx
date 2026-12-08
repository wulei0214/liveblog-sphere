/**
 * 用户菜单（Apple 风）
 *
 * 未登录：显示「登录」胶囊按钮
 * 已登录：头像 + 下拉（个人主页 / 写文章 / 后台 / 退出）
 */
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, FileText, LogOut, PenLine, Settings, User, UserCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const UserMenu: React.FC = () => {
  const { user, isAuthenticated, isAdminUser, permissions, logout } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleLogout = async () => {
    setBusy(true);
    try {
      await logout();
      toast({ title: '已退出登录' });
      navigate('/');
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthenticated || !user) {
    return (
      <Link
        to="/login"
        className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90"
      >
        登录
      </Link>
    );
  }

  const display = user.display_name || user.username;
  const initial = display.trim().slice(0, 1).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-full p-1 pr-3 transition hover:bg-secondary"
          aria-label="用户菜单"
        >
          {user.avatar_url ? (
            <img src={user.avatar_url} alt="" className="h-7 w-7 rounded-full object-cover" />
          ) : (
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-xs font-semibold">
              {initial}
            </span>
          )}
          <span className="hidden text-sm font-medium sm:inline">{display}</span>
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56 rounded-xl">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{display}</p>
          <p className="truncate text-xs text-muted-foreground">@{user.username}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        <DropdownMenuItem asChild>
          <Link to={`/profile/${user.id}`} className="cursor-pointer">
            <UserCircle className="mr-2 h-4 w-4" />
            个人主页
          </Link>
        </DropdownMenuItem>

        {permissions.publishPosts && (
          <>
            <DropdownMenuItem asChild>
              <Link to="/my-posts" className="cursor-pointer">
                <FileText className="mr-2 h-4 w-4" />
                我的文章
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/create" className="cursor-pointer">
                <PenLine className="mr-2 h-4 w-4" />
                写文章
              </Link>
            </DropdownMenuItem>
          </>
        )}

        <DropdownMenuItem asChild>
          <Link to="/favorites" className="cursor-pointer">
            <Bookmark className="mr-2 h-4 w-4" />
            我的收藏
          </Link>
        </DropdownMenuItem>

        {isAdminUser && (
          <DropdownMenuItem asChild>
            <Link to="/admin" className="cursor-pointer">
              <Settings className="mr-2 h-4 w-4" />
              管理后台
            </Link>
          </DropdownMenuItem>
        )}

        <DropdownMenuItem asChild>
          <Link to="/profile-settings" className="cursor-pointer">
            <User className="mr-2 h-4 w-4" />
            账号设置
          </Link>
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={handleLogout}
          disabled={busy}
          className="cursor-pointer text-destructive focus:text-destructive"
        >
          <LogOut className="mr-2 h-4 w-4" />
          退出登录
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default UserMenu;