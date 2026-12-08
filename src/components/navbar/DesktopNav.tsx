
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, PenLine, Settings } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

/**
 * 桌面导航
 * 已移除「音乐 / 听闻」实验入口（与社区定位无关，且存在死链）。
 */
const DesktopNav = () => {
  const { isAdminUser, isAuthenticated } = useAuth();
  const location = useLocation();

  const links = [
    { name: '首页', path: '/', icon: <Home size={16} />, show: true },
    { name: '写文章', path: '/create', icon: <PenLine size={16} />, show: isAuthenticated },
    { name: '后台', path: '/admin', icon: <Settings size={16} />, show: isAdminUser },
  ].filter((l) => l.show);

  return (
    <nav className="hidden items-center gap-1 md:flex">
      {links.map((link) => {
        const active = location.pathname === link.path;
        return (
          <Link
            key={link.path}
            to={link.path}
            className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-sm transition ${
              active
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {link.icon}
            {link.name}
          </Link>
        );
      })}
    </nav>
  );
};

export default DesktopNav;
