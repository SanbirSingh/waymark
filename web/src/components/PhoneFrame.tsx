import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, isMockEnabled } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { useTheme } from '../hooks/useTheme';
import { lifeStageLabel } from '../lib/format';
import { ToastProvider } from './Toast';
import { Avatar, Segmented } from './visual';
import { Button } from './ui';

const PHONE_W = 390;
const PHONE_H = 844;
const BEZEL = 10;
const OUTER_W = PHONE_W + BEZEL * 2;
const OUTER_H = PHONE_H + BEZEL * 2;
const PANEL_W = 256;
const GAP = 32;

const FramedContext = createContext<boolean>(false);
/** True when the app is rendered inside the desktop phone frame. */
export function useFramed(): boolean {
  return useContext(FramedContext);
}

function wantsFrame(): boolean {
  if (typeof window === 'undefined') return false;
  const off = new URLSearchParams(window.location.search).get('frame') === '0';
  return !off && window.matchMedia('(min-width: 768px)').matches;
}

function useFrameMode(): boolean {
  const [framed, setFramed] = useState<boolean>(wantsFrame);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const update = (): void => setFramed(wantsFrame());
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return framed;
}

function useScale(): number {
  const calc = (): number => Math.min(1, (window.innerHeight - 32) / OUTER_H, (window.innerWidth - PANEL_W - GAP - 32) / OUTER_W);
  const [scale, setScale] = useState<number>(calc);
  useEffect(() => {
    const on = (): void => setScale(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return Math.max(0.5, scale);
}

function useClock(): string {
  const fmt = (): string => new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit', hour12: false }).format(new Date());
  const [t, setT] = useState<string>(fmt);
  useEffect(() => { const id = window.setInterval(() => setT(fmt()), 20000); return () => window.clearInterval(id); }, []);
  return t;
}

function StatusBar(): ReactNode {
  const time = useClock();
  return (
    <div aria-hidden="true" className="absolute inset-x-0 top-0 z-30 flex h-11 items-end justify-between bg-surface px-7 pb-1.5 text-ink">
      <span className="money text-sm font-bold">{time}</span>
      <span className="flex items-center gap-1.5">
        <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1" /><rect x="5" y="5" width="3" height="7" rx="1" /><rect x="10" y="2.5" width="3" height="9.5" rx="1" /><rect x="15" y="0" width="3" height="12" rx="1" /></svg>
        <svg width="16" height="12" viewBox="0 0 24 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M2 6.5a15 15 0 0 1 20 0" /><path d="M6 11a9 9 0 0 1 12 0" /><circle cx="12" cy="15.5" r="1.2" fill="currentColor" /></svg>
        <svg width="26" height="12" viewBox="0 0 26 12" fill="none"><rect x="0.7" y="0.7" width="22" height="10.6" rx="3.2" stroke="currentColor" strokeOpacity="0.45" /><rect x="2.4" y="2.4" width="15" height="7.2" rx="1.8" fill="currentColor" /><rect x="24" y="4" width="1.6" height="4" rx="0.8" fill="currentColor" fillOpacity="0.45" /></svg>
      </span>
    </div>
  );
}

function DemoPanel(): ReactNode {
  const { userId, setUserId } = useCurrentUser();
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();
  const users = useApi(() => api.listUsers(), []);
  return (
    <aside aria-label="Demo controls" className="order-first w-64 shrink-0 space-y-4 rounded-3xl bg-card p-4 shadow-soft" style={{ maxHeight: 'calc(100dvh - 2rem)', overflowY: 'auto' }}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold tracking-wide">DEMO</h2>
        {isMockEnabled() ? <span className="text-xs text-muted">Mock data</span> : null}
      </div>
      <div className="space-y-1">
        <p className="text-xs font-semibold text-muted">Person</p>
        {users.loading ? <p className="text-sm text-muted">Loading…</p> : null}
        {users.error ? (
          <p className="flex items-center gap-2 text-sm text-caution">
            Couldn’t load people
            <button type="button" onClick={users.reload} className="min-h-9 font-semibold text-ink underline underline-offset-4">Retry</button>
          </p>
        ) : null}
        <ul className="space-y-1">
          {users.data?.map((u) => (
            <li key={u.id}>
              <button type="button" aria-pressed={userId === u.id} onClick={() => { setUserId(u.id); navigate('/'); }}
                className={`flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left ${userId === u.id ? 'bg-sunken ring-2 ring-ink' : ''}`}>
                <Avatar name={u.displayName} size="size-9" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{u.displayName}, {u.age}</span>
                  <span className="block truncate text-xs text-muted">{u.tagline ?? lifeStageLabel(u.lifeStage)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-1">
        <p className="text-xs font-semibold text-muted">Appearance</p>
        <Segmented label="Appearance" value={theme} onChange={setTheme} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Auto' }]} />
      </div>
      <Button variant="secondary" full onClick={() => { setUserId(null); navigate('/onboarding'); }}>Start onboarding</Button>
    </aside>
  );
}

/**
 * Wide screens: the app lives in a centred phone frame (scaled to fit the height) and the DEMO controls sit
 * in a panel beside it. Narrow screens, or `?frame=0`: the app is full screen as before.
 * The screen element has a transform, so `position: fixed` children (tab bar, sheets, toasts) stay inside it.
 */
export function PhoneLayout({ children }: { children: ReactNode }): ReactNode {
  const framed = useFrameMode();
  const scale = useScale();
  const ctx = useMemo<boolean>(() => framed, [framed]);

  if (!framed) {
    return <FramedContext.Provider value={false}><ToastProvider>{children}</ToastProvider></FramedContext.Provider>;
  }
  return (
    <FramedContext.Provider value={ctx}>
      <div className="fixed inset-0 flex items-center justify-center bg-surface" style={{ gap: GAP }}>
        <div style={{ width: OUTER_W * scale, height: OUTER_H * scale }}>
          <div style={{ width: OUTER_W, height: OUTER_H, transform: `scale(${scale})`, transformOrigin: 'top left', padding: BEZEL, borderRadius: 58 }} className="relative bg-[#0c0c0e] shadow-pop ring-1 ring-border-strong">
            <div style={{ width: PHONE_W, height: PHONE_H, borderRadius: 48, transform: 'translateZ(0)' }} className="relative overflow-hidden bg-surface">
              <ToastProvider>
                <StatusBar />
                <div aria-hidden="true" className="absolute left-1/2 top-2 z-50 h-7 w-24 -translate-x-1/2 rounded-pill bg-black" />
                <div id="phone-scroll" className="absolute inset-x-0 bottom-0 top-11 overflow-y-auto overscroll-contain">{children}</div>
              </ToastProvider>
            </div>
          </div>
        </div>
        <DemoPanel />
      </div>
    </FramedContext.Provider>
  );
}
