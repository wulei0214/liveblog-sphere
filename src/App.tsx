/**
 * 应用路由（重构版）
 *
 * 移除实验模块（music / heard / music-login-qq / auth-phone / admin-login / set-nickname），
 * 保留并新增社区核心路由。所有需要登录的页面由 RequireAuth 包裹。
 */
import * as React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from '@/components/ui/toaster';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';

import Index from './pages/Index';
import Login from './pages/Login';
import Register from './pages/Register';
import Post from './pages/Post';
import Create from './pages/Create';
import Edit from './pages/Edit';
import Profile from './pages/Profile';
import ProfileSettings from './pages/ProfileSettings';
import ResetPassword from './pages/ResetPassword';
import DeleteAccount from './pages/DeleteAccount';
import AdminDashboard from './pages/AdminDashboard';
import MyPosts from './pages/MyPosts';
import Favorites from './pages/Favorites';
import TaxonomyAdmin from './pages/TaxonomyAdmin';
import NotFound from './pages/NotFound';

/** 登录守卫：未登录跳转登录页并记住来源 */
const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
};

/** active 成员守卫：已登录但非 active 成员时提示 */
const RequireMember: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isActiveMember, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-primary" />
      </div>
    );
  }
  if (!isActiveMember) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">尚未加入社区</h1>
        <p className="mt-3 text-muted-foreground">
          你的账号还没有有效的成员资格。请使用邀请码完成加入，或联系管理员。
        </p>
        <a
          href="/register"
          className="mt-6 inline-block rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground"
        >
          使用邀请码加入
        </a>
      </div>
    );
  }
  return <>{children}</>;
};

function AppRoutes() {
  return (
    <Routes>
      {/* 公开可读 */}
      <Route path="/" element={<Index />} />
      <Route path="/post/:id" element={<Post />} />
      <Route path="/profile/:id" element={<Profile />} />

      {/* 认证 */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route
        path="/profile-settings"
        element={
          <RequireAuth>
            <ProfileSettings />
          </RequireAuth>
        }
      />

      <Route
        path="/delete-account"
        element={
          <RequireAuth>
            <DeleteAccount />
          </RequireAuth>
        }
      />

      {/* 需登录 */}
      <Route
        path="/create"
        element={
          <RequireAuth>
            <RequireMember>
              <Create />
            </RequireMember>
          </RequireAuth>
        }
      />
      <Route
        path="/edit/:id"
        element={
          <RequireAuth>
            <RequireMember>
              <Edit />
            </RequireMember>
          </RequireAuth>
        }
      />
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <AdminDashboard />
          </RequireAuth>
        }
      />
      <Route
        path="/admin/taxonomy"
        element={
          <RequireAuth>
            <TaxonomyAdmin />
          </RequireAuth>
        }
      />

      {/* 我的 */}
      <Route
        path="/my-posts"
        element={
          <RequireAuth>
            <RequireMember>
              <MyPosts />
            </RequireMember>
          </RequireAuth>
        }
      />
      <Route
        path="/favorites"
        element={
          <RequireAuth>
            <RequireMember>
              <Favorites />
            </RequireMember>
          </RequireAuth>
        }
      />

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function AppContent() {
  return (
    <div className="min-h-screen bg-background antialiased">
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
          <Toaster />
        </BrowserRouter>
      </AuthProvider>
    </div>
  );
}

function App() {
  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
}

export default App;