import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';

export type Module = { key: string; group: 'MAIN' | 'WORKSPACE' | 'ACCOUNT'; phase: number; built: boolean; label: string };
export type Me = {
  user: { id: string; email: string; fullName: string; mobile: string; isOwner: boolean; role: string };
  tenant: { id: string; name: string; category: string; categoryLabel: string; currency: string; onboardingCompleted: boolean };
  permissions: string[]; modules: Module[]; widgets: { title: string; phase: number }[]; vocabulary: Record<string, string>;
  subscription: { status: string; effectiveStatus: string; hasAccess: boolean; remainingDays: number; trialStart: string | null; trialEnd: string | null; periodEnd: string | null };
};

type AuthState = { me: Me | null; loading: boolean; refresh: () => Promise<void>; setMe: (m: Me | null) => void; logout: () => Promise<void> };
const Ctx = createContext<AuthState>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    if (window.location.pathname.startsWith('/admin')) { setLoading(false); return; } // admin area has its own session
    try { setMe(await api.get<Me>('/auth/me')); }
    catch (e) { if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setMe(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const logout = useCallback(async () => { await api.post('/auth/logout').catch(() => undefined); setMe(null); }, []);
  return <Ctx.Provider value={{ me, loading, refresh, setMe, logout }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
export const can = (me: Me | null, perm: string) => !!me && (me.permissions.includes('*') || me.permissions.includes(perm));
