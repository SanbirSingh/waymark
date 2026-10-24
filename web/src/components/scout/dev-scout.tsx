import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import { Scout } from '../../screens/Scout';
import { ToastProvider } from '../Toast';
import { UserProvider } from '../../hooks/useCurrentUser';

// Dev-only harness: a 390x844 transformed box (so fixed children stay inside) with a stub tab bar.
try { localStorage.setItem('waymark.userId', 'demo-still-broke'); } catch { /* ignore */ }
const theme = new URLSearchParams(window.location.search).get('theme');
if (theme === 'dark' || theme === 'light') document.documentElement.classList.add(theme);

function Harness(): ReactNode {
  return (
    <div className="flex min-h-dvh items-start justify-center bg-neutral-300 p-4">
      <div className="relative h-[844px] w-[390px] overflow-hidden bg-surface" style={{ transform: 'translateZ(0)' }}>
        <ToastProvider>
          <div id="phone-scroll" className="absolute inset-0 overflow-y-auto"><main className="px-4 pb-32 pt-12"><Scout /></main></div>
          <nav aria-label="Main" className="fixed inset-x-0 bottom-3 z-30 mx-auto w-full max-w-md px-4">
            <div className="flex h-16 rounded-3xl bg-card shadow-pop" />
          </nav>
        </ToastProvider>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><UserProvider><Harness /></UserProvider></StrictMode>);
