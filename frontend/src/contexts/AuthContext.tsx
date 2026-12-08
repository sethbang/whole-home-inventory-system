import React, { createContext, useEffect, useState } from 'react';
import { User, auth } from '../api/client';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './useAuth';
import { useDevMode } from './useDevMode';
import { isDevBypassAllowed } from '../lib/devBypass';
import { logger } from '../lib/logger';
import { clearUserData } from '../lib/clearUserData';

const DEV_BUILD = import.meta.env.DEV;

// Fallback user used only in development when dev mode is toggled on.
const DEV_USER: User = {
  id: 'a7a41c99-5555-4191-9b62-5e39b347b515',
  email: 'admin@example.com',
  username: 'admin',
  is_active: true,
  // v3.2: dev bypass user is admin so /settings is reachable without
  // registering a real user.
  is_admin: true,
  created_at: new Date().toISOString(),
};

/**
 * Compute whether dev bypass is active for this render.
 *
 * Even in a dev build, we refuse to trust localStorage state to impersonate
 * the admin account if the app is being served from a host that isn't
 * loopback or private-LAN — this guards against a dev build leaking onto the
 * public internet via a tunnel / misconfigured reverse proxy.
 */
function resolveBypass(isDevMode: boolean): boolean {
  if (!DEV_BUILD || !isDevMode) return false;
  if (typeof window === 'undefined') return false;
  const hostname = window.location?.hostname ?? '';
  const allowed = isDevBypassAllowed(DEV_BUILD, hostname);
  if (!allowed) {
    logger.warn(
      'dev bypass requested but hostname is not loopback/private; refusing.',
      { hostname },
    );
  }
  return allowed;
}

export interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (email: string, username: string, password: string) => Promise<void>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { isDevMode } = useDevMode();
  const bypass = resolveBypass(isDevMode);

  useEffect(() => {
    if (bypass) {
      setUser(DEV_USER);
      localStorage.setItem('whis_token', 'dev_token');
      setIsLoading(false);
      return;
    }

    const token = localStorage.getItem('whis_token');
    if (token) {
      auth.getCurrentUser()
        .then((u) => setUser(u))
        .catch(() => {
          localStorage.removeItem('whis_token');
          navigate('/login');
        })
        .finally(() => setIsLoading(false));
    } else {
      setIsLoading(false);
    }
  }, [navigate, bypass]);

  const login = async (username: string, password: string) => {
    if (bypass) {
      setUser(DEV_USER);
      localStorage.setItem('whis_token', 'dev_token');
      navigate('/');
      return;
    }

    const response = await auth.login({ username, password });
    // Drop anything cached for whoever used this browser before, including
    // a session that expired (the 401 redirect doesn't go through logout).
    await clearUserData();
    localStorage.setItem('whis_token', response.access_token);
    const u = await auth.getCurrentUser();
    setUser(u);
    navigate('/');
  };

  const register = async (email: string, username: string, password: string) => {
    if (bypass) {
      setUser(DEV_USER);
      localStorage.setItem('whis_token', 'dev_token');
      navigate('/');
      return;
    }

    await auth.register({ email, username, password });
    await login(username, password);
  };

  const logout = () => {
    localStorage.removeItem('whis_token');
    void clearUserData();
    setUser(null);
    navigate('/login');
  };

  return (
    <AuthContext.Provider value={{ user, isLoading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  const { isDevMode } = useDevMode();
  const navigate = useNavigate();
  const bypass = resolveBypass(isDevMode);

  useEffect(() => {
    if (!isLoading && !user && !bypass) {
      navigate('/login');
    }
  }, [user, isLoading, navigate, bypass]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
      </div>
    );
  }

  return bypass || user ? <>{children}</> : null;
}
