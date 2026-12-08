/**
 * 认证上下文（重写：对接自托管后端 /api/auth/*）
 *
 * 职责：
 * - 维护当前会话身份（profile + permissions + membershipStatus）
 * - 提供登录 / 注册 / 登出 / 刷新
 * - 启动时静默拉取 /auth/me（无会话则为 null，不报错）
 *
 * 注意：安全性由后端 cookie + 服务端中间件保证；前端状态只用于界面呈现。
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type ApiMe, type ApiProfile, type ApiPermissions } from '@/lib/api';

export interface AuthUser extends ApiProfile {
  membershipStatus: ApiMe['membershipStatus'];
}

export interface AuthContextValue {
  /** 当前业务身份；未登录或未注册社区时为 null */
  user: AuthUser | null;
  permissions: ApiPermissions;
  membershipStatus: ApiMe['membershipStatus'];
  isAuthenticated: boolean;
  /** 已登录且是 active 成员 */
  isActiveMember: boolean;
  isAdminUser: boolean;
  /** 是否持有某项权限（publish_posts / manage_members / moderate_content） */
  hasPermission: (code: keyof ApiPermissions) => boolean;
  isLoading: boolean;
  /** 登录失败的最近一次错误（供表单展示） */
  error: string | null;

  login(email: string, password: string): Promise<void>;
  register(input: { code: string; email: string; password: string; username: string }): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
  clearError(): void;
}

const EMPTY_PERMISSIONS: ApiPermissions = {
  publishPosts: false,
  manageMembers: false,
  moderateContent: false,
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const toUser = (me: ApiMe | null): AuthUser | null => {
  if (!me?.profile) return null;
  return { ...me.profile, membershipStatus: me.membershipStatus };
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [me, setMe] = useState<ApiMe | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try {
      const data = await api.auth.me();
      setMe(data);
    } catch (err) {
      // 401 属正常未登录状态，不作为错误
      if (!(err instanceof ApiError && err.code === 'unauthenticated')) {
        console.error('获取会话失败', err);
      }
      setMe(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadMe();
      if (!cancelled) setIsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMe]);

  const login = useCallback(
    async (email: string, password: string) => {
      setError(null);
      try {
        await api.auth.login({ email, password });
        await loadMe();
      } catch (err) {
        setError(err instanceof Error ? err.message : '登录失败');
        throw err;
      }
    },
    [loadMe]
  );

  const register = useCallback(
    async (input: { code: string; email: string; password: string; username: string }) => {
      setError(null);
      try {
        await api.auth.register(input);
        await loadMe();
      } catch (err) {
        setError(err instanceof Error ? err.message : '注册失败');
        throw err;
      }
    },
    [loadMe]
  );

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      setMe(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    await loadMe();
  }, [loadMe]);

  const value = useMemo<AuthContextValue>(() => {
    const user = toUser(me);
    const permissions = me?.permissions ?? EMPTY_PERMISSIONS;
    return {
      user,
      permissions,
      membershipStatus: me?.membershipStatus ?? null,
      isAuthenticated: Boolean(me),
      isActiveMember: me?.membershipStatus === 'active',
      isAdminUser: permissions.manageMembers,
      hasPermission: (code) => Boolean(permissions[code]),
      isLoading,
      error,
      login,
      register,
      logout,
      refresh,
      clearError: () => setError(null),
    };
  }, [me, isLoading, error, login, register, logout, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextValue => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth 必须在 AuthProvider 内使用');
  }
  return context;
};