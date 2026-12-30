import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  AuthUser,
  getSession,
  loginRequest,
  logoutRequest,
  request,
  setSession,
  setSessionExpireHandler,
} from './api';

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  signIn: (email: string, password: string) => Promise<AuthUser>;
  signOut: () => Promise<void>;
  request: typeof request;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => getSession()?.user ?? null);

  useEffect(() => {
    setSessionExpireHandler(() => setUser(null));
    return () => setSessionExpireHandler(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const data = await loginRequest({ email: email.trim(), password });
    setSession({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      user: data.user,
    });
    setUser(data.user);
    return data.user;
  }, []);

  const signOut = useCallback(async () => {
    await logoutRequest();
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user && getSession()?.accessToken),
      signIn,
      signOut,
      request,
    }),
    [user, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth harus digunakan di dalam AuthProvider');
  return context;
}
