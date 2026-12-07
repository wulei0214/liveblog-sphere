import React, { createContext, useContext, ReactNode, useState, useEffect } from 'react';
import { useToast } from '@/hooks/use-toast';
import { AuthContextType, AppUser } from '@/types/auth';
import { supabase } from '@/integrations/supabase/client';
import { Session, User } from '@supabase/supabase-js';
import { getCurrentUser, logoutUser } from '@/repositories/user/authSession';

/**
 * profiles 读侧列白名单（DB-10A）
 *
 * 依据 docs/sql/identity-content-schema-reference.sql 的列级授权：
 * GRANT SELECT (id, username, display_name, avatar_url, bio, created_at) ON profiles。
 * 禁止 select('*')：auth_user_id / is_anonymized / anonymized_at / directory_visible /
 * updated_at / phone 均不在公开列授权内，客户端不得读取。
 * 三处查询（登录态变更 / 首屏 / 手动刷新）共用同一份白名单，保证与 DB-10B 一致。
 */
const PROFILE_COLUMNS = 'id, username, display_name, avatar_url, bio, created_at' as const;

/** 白名单查询返回的 profiles 行形状（snake_case，与 DB-10B 列授权一致） */
type ProfileRow = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  created_at: string;
};

/**
 * 注意：仓库内 Supabase 生成类型（src/integrations/supabase/types.ts）仍是旧 schema，
 * 不含 display_name/avatar_url，会把白名单列误报为 SelectQueryError。
 * DB-10A 按目标 schema（docs/sql 参考稿）编写查询，返回行经 unknown 断言为 ProfileRow；
 * 生成类型过期问题在 DB-06（类型再生成）时彻底解决，届时移除 unknown 断言。
 */

/** 将白名单行映射为 AppUser 形状（camelCase），避免旧字段名残留在消费方 */
const toAppUser = (profile: ProfileRow): AppUser => ({
  id: profile.id,
  username: profile.username ?? profile.display_name ?? profile.id,
  avatar: profile.avatar_url ?? undefined,
  bio: profile.bio ?? undefined,
  createdAt: new Date(profile.created_at),
});

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { toast } = useToast();
  const [user, setUser] = useState<AppUser | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Local Vite development must never contact the old Supabase project.
    if (import.meta.env.DEV) {
      const syncLocalUser = () => {
        const localUser = getCurrentUser();
        setUser(localUser ? { ...localUser } : null);
        setSupabaseUser(null);
        setSession(null);
        setIsLoading(false);
      };
      syncLocalUser();
      window.addEventListener('local-auth-change', syncLocalUser);
      window.addEventListener('storage', syncLocalUser);
      return () => {
        window.removeEventListener('local-auth-change', syncLocalUser);
        window.removeEventListener('storage', syncLocalUser);
      };
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      setSession(nextSession);
      setSupabaseUser(nextSession?.user || null);
      if (nextSession?.user) {
        try {
          const { data: profile, error: profileError } = await supabase
            .from('profiles')
            .select(PROFILE_COLUMNS)
            .eq('id', nextSession.user.id)
            .single();
          if (profileError) throw profileError;
          setUser(profile ? toAppUser(profile as unknown as ProfileRow) : null);
        } catch (error) {
          console.error('获取用户资料失败', error);
          setUser(null);
        }
      } else {
        setUser(null);
      }
      setIsLoading(false);
    });

    const fetchInitialSession = async () => {
      try {
        const { data: { session: initialSession } } = await supabase.auth.getSession();
        setSession(initialSession);
        setSupabaseUser(initialSession?.user || null);
        if (initialSession?.user) {
          const { data: profile, error: profileError } = await supabase
            .from('profiles')
            .select(PROFILE_COLUMNS)
            .eq('id', initialSession.user.id)
            .single();
          if (profileError) throw profileError;
          setUser(profile ? toAppUser(profile as unknown as ProfileRow) : null);
        }
      } catch (error) {
        console.error('获取会话失败', error);
      } finally {
        setIsLoading(false);
      }
    };
    void fetchInitialSession();
    return () => subscription.unsubscribe();
  }, []);

  const handleLogout = async () => {
    if (import.meta.env.DEV) {
      logoutUser();
      setUser(null);
      setSupabaseUser(null);
      setSession(null);
      return;
    }
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setUser(null);
      setSupabaseUser(null);
      setSession(null);
    } catch (error) {
      toast({
        title: '退出失败',
        description: error instanceof Error ? error.message : '请稍后重试',
        variant: 'destructive',
      });
    }
  };

  const refreshUser = async () => {
    if (import.meta.env.DEV) {
      const localUser = getCurrentUser();
      setUser(localUser ? { ...localUser } : null);
      return;
    }
    if (!supabaseUser) return;
    try {
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('id', supabaseUser.id)
        .single();
      if (profileError) throw profileError;
      if (profile) setUser(toAppUser(profile as unknown as ProfileRow));
    } catch (error) {
      console.error('刷新用户信息失败', error);
    }
  };

  const value: AuthContextType = {
    user,
    supabaseUser,
    isLoading,
    isAuthenticated: !!user,
    isAdminUser: user?.role === 'admin',
    logout: handleLogout,
    refreshUser,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
