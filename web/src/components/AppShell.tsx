import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { RouteBoundary } from './RouteBoundary';
import { api, isMockEnabled } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { Icon } from './icons';
import { ScoutMark } from './scout/ScoutMark';
import { useFramed } from './PhoneFrame';
import type { IconName } from './icons';

function DemoStrip(): ReactNode {
  const { userId, setUserId } = useCurrentUser();
  const navigate = useNavigate();
  const users = useApi(() => api.listUsers(), []);
  return (
    <div className="flex min-h-9 items-center gap-2 bg-brand px-4 text-on-brand">
      <span className="text-xs font-bold tracking-wide">DEMO</span>
      <label htmlFor="demo-person" className="sr-only">Demo person</label>
      <select
        id="demo-person" value={userId ?? ''} disabled={!users.data}
        onChange={(e) => { setUserId(e.target.value || null); navigate(e.target.value ? '/' : '/welcome'); }}
        className="min-h-9 min-w-0 flex-1 bg-transparent text-xs font-medium text-on-brand [&_option]:bg-white [&_option]:text-black"
      >
        <option value="">{users.loading ? 'Loading people…' : users.error ? 'Couldn’t load people' : 'Choose a demo person'}</option>
        {users.data?.map((u) => <option key={u.id} value={u.id}>{u.displayName}, {u.age}{u.tagline ? ` · ${u.tagline}` : ''}</option>)}
      </select>
      {isMockEnabled() ? <span className="shrink-0 text-xs opacity-80">Mock</span> : null}
    </div>
  );
}

// Luca sits in the middle as the app's mark; Add is a normal tab and Pulse comes last.
const TABS: { to: string; label: string; icon: IconName; end?: boolean; center?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'house', end: true },
  { to: '/plan', label: 'Goals', icon: 'target' },
  { to: '/scout', label: 'Luca', icon: 'sparkles', center: true },
  { to: '/add', label: 'Add', icon: 'plus' },
  { to: '/pulse', label: 'Pulse', icon: 'users' },
];

function TabBar(): ReactNode {
  const { pathname } = useLocation();
  // Trends and account pages belong to Home; Me has no tab (the avatar on Home opens it).
  const homeActive = pathname === '/' || pathname.startsWith('/trends') || pathname.startsWith('/accounts');
  return (
    <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-md">
      {/* Soft fade so content dissolves as it scrolls under the bar. */}
      <div aria-hidden="true" className="h-8 bg-gradient-to-t from-surface to-transparent" />
      {/* Frosted strip: content under it only reads as a blur. */}
      <div className="pointer-events-auto bg-surface/60 px-4 backdrop-blur-xl backdrop-saturate-150">
        <ul className="flex h-16 items-stretch rounded-3xl bg-card/85 px-1 shadow-pop ring-1 ring-border backdrop-blur-xl backdrop-saturate-150">
          {TABS.map((t) => (
            <li key={t.to} className="flex-1">
              <NavLink to={t.to} end={t.end} aria-label={t.label} className={({ isActive: routeActive }) => `flex h-full min-h-11 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${(t.to === '/' ? homeActive : routeActive) ? 'text-ink' : 'text-muted'}`}>
                {({ isActive: routeActive }) => { const isActive = t.to === '/' ? homeActive : routeActive; return t.center ? (
                  <span className={`flex size-14 items-center justify-center rounded-pill ${isActive ? 'bg-sunken' : ''}`}><ScoutMark size="size-10" /></span>
                ) : (
                  <>
                    <span className={`flex h-8 w-12 items-center justify-center rounded-pill ${isActive ? 'bg-brand text-on-brand' : ''}`}><Icon name={t.icon} size={20} /></span>
                    <span>{t.label}</span>
                  </>
                ); }}
              </NavLink>
            </li>
          ))}
        </ul>
      </div>
      {/* Solid canvas under the bar down to the screen edge (and the home-indicator inset on phones). */}
      <div aria-hidden="true" className="pointer-events-auto h-[calc(0.75rem+env(safe-area-inset-bottom))] bg-surface" />
    </nav>
  );
}

/** App column: centred max-w-md on wide screens without the frame. `tabs` shows the floating tab bar (needs a selected user). */
export function AppShell({ tabs }: { tabs: boolean }): ReactNode {
  const { userId } = useCurrentUser();
  const navigate = useNavigate();
  const framed = useFramed();
  const { pathname } = useLocation();
  useEffect(() => { if (tabs && !userId) navigate('/welcome', { replace: true }); }, [tabs, userId, navigate]);
  useEffect(() => {
    if (framed) document.getElementById('phone-scroll')?.scrollTo(0, 0); else window.scrollTo(0, 0);
  }, [pathname, framed]);
  return (
    <div className={`flex justify-center bg-surface ${framed ? 'min-h-full' : 'min-h-dvh'}`}>
      <div className={`relative flex w-full max-w-md flex-col bg-surface ${framed ? 'min-h-full' : 'min-h-dvh md:border-x md:border-border'}`}>
        {framed ? null : <header className="sticky top-0 z-20 bg-surface"><DemoStrip /></header>}
        <main className={`flex-1 px-4 pt-3 ${tabs ? 'pb-36' : 'pb-8'}`}>
          <RouteBoundary resetKey={pathname}><Outlet /></RouteBoundary>
        </main>
        {tabs ? <TabBar /> : null}
      </div>
    </div>
  );
}
