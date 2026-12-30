'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  ApiFetch,
  bestEffortServerLogout,
  createApiFetch,
} from './api';
import { isOpsRole, type AuthSession, type TokenResponse, type UserRole } from './types';

type AccessDeniedInfo = {
  email: string;
  fullName: string;
  role: string;
};

type AuthContextValue = {
  session: AuthSession | null;
  accessDenied: AccessDeniedInfo | null;
  notice: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  dismissAccessDenied: () => void;
  apiFetch: ApiFetch;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [accessDenied, setAccessDenied] = useState<AccessDeniedInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sessionRef = useRef<AuthSession | null>(null);

  const applySession = useCallback((next: AuthSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const apiFetch = useMemo<ApiFetch>(
    () =>
      createApiFetch({
        getTokens: () => sessionRef.current,
        onRefreshed: (tokens) => {
          const current = sessionRef.current;
          if (current) {
            applySession({ ...current, ...tokens });
          }
        },
        onSessionExpired: () => {
          const hadSession = sessionRef.current !== null;
          applySession(null);
          if (hadSession) {
            setNotice('Sesi Anda telah berakhir. Silakan masuk kembali.');
          }
        },
      }),
    [applySession],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      setNotice(null);
      setAccessDenied(null);

      const res = await apiFetch<TokenResponse>('/auth/login', {
        method: 'POST',
        body: { email: email.trim(), password },
        skipAuth: true,
      });

      if (!res?.accessToken || !res?.refreshToken || !res?.user) {
        throw new Error('Respons login dari server tidak lengkap.');
      }

      if (!isOpsRole(res.user.role as UserRole)) {
        bestEffortServerLogout(res.accessToken);
        applySession(null);
        setAccessDenied({
          email: res.user.email,
          fullName: res.user.fullName,
          role: res.user.role,
        });
        return;
      }

      applySession({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        user: res.user,
      });
    },
    [apiFetch, applySession],
  );

  const logout = useCallback(() => {
    const token = sessionRef.current?.accessToken;
    applySession(null);
    setAccessDenied(null);
    if (token) {
      bestEffortServerLogout(token);
    }
  }, [applySession]);

  const dismissAccessDenied = useCallback(() => {
    setAccessDenied(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      accessDenied,
      notice,
      login,
      logout,
      dismissAccessDenied,
      apiFetch,
    }),
    [session, accessDenied, notice, login, logout, dismissAccessDenied, apiFetch],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider.');
  }
  return ctx;
}
