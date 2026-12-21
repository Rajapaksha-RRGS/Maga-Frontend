import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { login as authLogin } from '../features/auth/services/authService';
import { cacheManager } from '../utils/cacheManager';
import { isTokenExpired, getTokenRemainingMs } from '../utils/token';

export type Role = 'super_admin' | 'admin' | 'supervisor';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: Role;
  tenantId: string;
  tenantName: string;
  token?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  tenantName: string | null;
  role: Role | null;
  isLoading: boolean;
  login: (tenant: string, username: string, password: string) => Promise<void>;
  logout: (reason?: 'expired' | 'manual') => void;
  switchActiveSite: (projectId: string, projectName: string) => void;
  resetToGlobalTenant: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const STORAGE_KEY = 'les_auth_user';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const logout = (reason?: 'expired' | 'manual'): void => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem('token');
    cacheManager.clear();
    queryClient.clear();
    if (reason === 'expired' && typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/login?expired=1');
    }
    setUser(null);
  };

  // Rehydrate from localStorage on mount (persists session across refreshes)
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      const token = localStorage.getItem('token');
      if (stored) {
        const parsed = JSON.parse(stored) as AuthUser;
        const activeToken = parsed.token || token;

        if (isTokenExpired(activeToken)) {
          console.warn('Stored session token has expired. Clearing session.');
          localStorage.removeItem(STORAGE_KEY);
          localStorage.removeItem('token');
          cacheManager.clear();
          setUser(null);
        } else {
          setUser(parsed);
        }
      }
    } catch {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem('token');
      cacheManager.clear();
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Timer to automatically log out when token expires in active session
  useEffect(() => {
    if (!user) return;
    const token = user.token || localStorage.getItem('token');
    const remainingMs = getTokenRemainingMs(token);

    if (remainingMs <= 0) {
      logout('expired');
      return;
    }

    const timer = setTimeout(() => {
      logout('expired');
    }, remainingMs);

    return () => clearTimeout(timer);
  }, [user]);

  const login = async (tenant: string, username: string, password: string): Promise<void> => {
    const loggedInUser = await authLogin(tenant, username, password);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(loggedInUser));
    cacheManager.clear();
    queryClient.clear();
    setUser(loggedInUser);
  };

  // Super Admin: switch active site tenant so all /admin/* pages (Time Entry, Reports, etc.) scope cleanly to that project
  const switchActiveSite = (projectId: string, projectName: string): void => {
    setUser((prev) => {
      if (!prev || prev.role !== 'super_admin') return prev;
      if (prev.tenantId === projectId && prev.tenantName === projectName) return prev;
      const updated: AuthUser = {
        ...prev,
        tenantId: projectId,
        tenantName: projectName,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      cacheManager.clear();
      queryClient.clear();
      return updated;
    });
  };

  // Super Admin: reset tenant context back to GLOBAL HQ when returning to /super-admin
  const resetToGlobalTenant = (): void => {
    setUser((prev) => {
      if (!prev || prev.role !== 'super_admin') return prev;
      if (prev.tenantId === 'GLOBAL') return prev;
      const updated: AuthUser = {
        ...prev,
        tenantId: 'GLOBAL',
        tenantName: 'Mäga Engineering HQ',
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      cacheManager.clear();
      queryClient.clear();
      return updated;
    });
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        tenantName: user?.tenantName ?? null,
        role: user?.role ?? null,
        isLoading,
        login,
        logout,
        switchActiveSite,
        resetToGlobalTenant,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
