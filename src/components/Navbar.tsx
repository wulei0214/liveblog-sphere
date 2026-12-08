
/**
 * Navbar 组件
 * 网站顶部导航栏，提供各页面的导航链接和用户登录状态显示
 * 样式走主题令牌（bg-background/72 玻璃拟态），亮暗模式自动适配
 */
import React, { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";

// 导入拆分的子组件
import NavbarBrand from "./navbar/NavbarBrand";
import DesktopNav from "./navbar/DesktopNav";
import UserMenu from "./navbar/UserMenu";
import MobileMenu from "./navbar/MobileMenu";
import ThemeToggle from "./ThemeToggle";
import NotificationBell from "./NotificationBell";

/**
 * 页面顶部导航栏组件
 */
const Navbar = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  return (
    <div className="glassmorphism fixed top-0 left-0 right-0 z-50">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="flex items-center justify-between h-16">
          {/* 网站Logo/名称 */}
          <NavbarBrand />

          {/* 桌面导航 */}
          <DesktopNav />

          {/* 右侧工具栏 */}
          <div className="flex items-center gap-2">
            {/* 通知 */}
            <NotificationBell />

            {/* 主题切换 */}
            <ThemeToggle />
            
            {/* 用户状态 */}
            <UserMenu />
            
            {/* 移动端菜单按钮 */}
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
            >
              {isMenuOpen ? (
                <X className="h-5 w-5" />
              ) : (
                <Menu className="h-5 w-5" />
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* 移动端导航菜单 */}
      <AnimatePresence>
        {isMenuOpen && <MobileMenu open={isMenuOpen} onOpenChange={setIsMenuOpen} />}
      </AnimatePresence>
    </div>
  );
};

export default Navbar;
