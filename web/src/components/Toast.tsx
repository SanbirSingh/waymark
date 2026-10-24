import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface ToastOptions {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Called when the toast times out without the action being used. */
  onExpire?: () => void;
  durationMs?: number;
}

interface ToastItem extends ToastOptions { id: number }
interface ToastApi { show: (t: ToastOptions) => void }

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}

export function ToastProvider({ children }: { children: ReactNode }): ReactNode {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef<number>(0);
  const timers = useRef<Map<number, number>>(new Map());

  const remove = useCallback((id: number): void => {
    const t = timers.current.get(id);
    if (t !== undefined) window.clearTimeout(t);
    timers.current.delete(id);
    setItems((list) => list.filter((x) => x.id !== id));
  }, []);

  const show = useCallback((opts: ToastOptions): void => {
    const id = ++counter.current;
    setItems((list) => [...list.slice(-1), { ...opts, id }]);
    const timer = window.setTimeout(() => {
      timers.current.delete(id);
      setItems((list) => list.filter((x) => x.id !== id));
      opts.onExpire?.();
    }, opts.durationMs ?? (opts.actionLabel ? 6000 : 4000));
    timers.current.set(id, timer);
  }, []);

  useEffect(() => {
    const map = timers.current;
    return () => { map.forEach((t) => window.clearTimeout(t)); };
  }, []);

  const api = useMemo<ToastApi>(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 top-14 z-50 flex flex-col items-center gap-2 px-4">
        {items.map((t) => (
          <div key={t.id} className="pointer-events-auto flex w-full max-w-sm animate-rise items-center gap-3 rounded-pill bg-ink px-5 py-2 text-surface shadow-pop">
            <p className="flex-1 text-sm font-medium">{t.message}</p>
            {t.actionLabel ? (
              <button
                type="button"
                className="min-h-11 shrink-0 rounded-md px-3 text-sm font-semibold underline"
                onClick={() => { remove(t.id); t.onAction?.(); }}
              >
                {t.actionLabel}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
