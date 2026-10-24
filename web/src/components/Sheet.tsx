import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './icons';
import { useFramed } from './PhoneFrame';

export interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** Bottom sheet on mobile, centred dialog from md. Esc and backdrop close it; focus moves in and returns. */
export function Sheet({ title, onClose, children }: SheetProps): ReactNode {
  const panel = useRef<HTMLDivElement>(null);
  const framed = useFramed();

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [onClose]);

  return (
    <div className={`fixed inset-0 z-40 flex items-end justify-center ${framed ? '' : 'md:items-center'}`}>
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={`relative max-h-full w-full max-w-md animate-rise overflow-y-auto rounded-t-3xl bg-card p-5 pb-8 shadow-pop outline-none ${framed ? '' : 'md:rounded-3xl md:p-6'}`}
      >
        <div className={`mx-auto mb-3 h-1.5 w-10 rounded-pill bg-border ${framed ? '' : 'md:hidden'}`} aria-hidden="true" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 items-center justify-center rounded-pill bg-sunken text-ink">
            <Icon name="x" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
