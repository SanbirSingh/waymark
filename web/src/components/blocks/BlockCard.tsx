import type { ReactNode } from 'react';

export interface BlockCardProps {
  title: string;
  /** Small node at the right of the title row (status, chip). */
  aside?: ReactNode;
  children: ReactNode;
  /** The one short supporting line. */
  footnote?: ReactNode;
  className?: string;
}

/** White rounded card: one-line title, the visual, at most one muted line. */
export function BlockCard({ title, aside, children, footnote, className = '' }: BlockCardProps): ReactNode {
  return (
    <section className={`space-y-4 rounded-3xl bg-card p-5 shadow-soft ${className}`}>
      <header className="flex items-center justify-between gap-3">
        <h3 className="min-w-0 flex-1 truncate text-base font-bold text-ink">{title}</h3>
        {aside}
      </header>
      {children}
      {footnote ? <p className="text-sm text-muted">{footnote}</p> : null}
    </section>
  );
}
