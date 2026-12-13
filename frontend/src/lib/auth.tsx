import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { setLocalCtx } from './offline/mode';

export type Module = { key: string; group: 'MAIN' | 'WORKSPACE' | 'ACCOUNT'; phase: number; built: boolean; label: string };
export type Me = {
  user: { id: string; email: string; fullName: string; mobile: string; isOwner: boolean; role: string };
  tenant: { id: string; name: string; category: string; categoryLabel: string; edition: 'cloud' | 'offline'; currency: string; onboardingCompleted: boolean };
  plan?: { code: string; tier: 'offline' | 'basic' | 'pro'; maxUsers: number | null; maxProfessionals: number | null; aiEnabled: boolean; integrationsEnabled: boolean };
  permissions: string[]; modules: Module[]; widgets: { title: string; phase: number }[]; vocabulary: Record<string, string>;
  subscription: { status: string; effectiveStatus: string; hasAccess: boolean; remainingDays: number; trialStart: string | null; trialEnd: string | null; periodEnd: string | null };
};

type AuthState = { me: Me | null; loading: boolean; refresh: () => Promise<void>; setMe: (m: Me | null) => void; logout: () => Promise<void> };
const Ctx = createContext<AuthState>(null as any);

const CACHE = 'asc_offline_me';
/** Offline edition: remember the last verified profile so the app opens with no internet. */
function applyLocal(m: Me | null, verifiedNow: boolean) {
  if (m && m.tenant.edition === 'offline') {
    let last = Date.now();
    if (verifiedNow) { try { localStorage.setItem(CACHE, JSON.stringify({ me: m, at: last })); } catch { /* ignore */ } }
    else { try { last = JSON.parse(localStorage.getItem(CACHE) ?? '{}').at ?? 0; } catch { last = 0; } }
    setLocalCtx({ tenantId: m.tenant.id, category: m.tenant.category, categoryLabel: m.tenant.categoryLabel, userName: m.user.fullName, hasAccess: m.subscription.hasAccess,
      remainingDays: m.subscription.remainingDays, lastOnlineCheck: last });
  } else setLocalCtx(null);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMeRaw] = useState<Me | null>(null);
  const setMe = useCallback((m: Me | null) => { applyLocal(m, true); setMeRaw(m); }, []);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    if (window.location.pathname.startsWith('/admin')) { setLoading(false); return; } // admin area has its own session
    try { setMe(await api.get<Me>('/auth/me')); }
    catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { try { localStorage.removeItem(CACHE); } catch { /* ignore */ } setMe(null); }
      else {
        // No connection: an Offline-edition owner can still open their data on this device.
        try { const c = JSON.parse(localStorage.getItem(CACHE) ?? 'null'); if (c?.me) { applyLocal(c.me, false); setMeRaw(c.me); } } catch { /* ignore */ }
      }
    }
    finally { setLoading(false); }
  }, [setMe]);
  useEffect(() => { void refresh(); }, [refresh]);
  const logout = useCallback(async () => { await api.post('/auth/logout').catch(() => undefined); try { localStorage.removeItem(CACHE); } catch { /* ignore */ } setMe(null); }, [setMe]);
  return <Ctx.Provider value={{ me, loading, refresh, setMe, logout }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
export const can = (me: Me | null, perm: string) => !!me && (me.permissions.includes('*') || me.permissions.includes(perm));
