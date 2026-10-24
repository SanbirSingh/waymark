import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/icons';

export function NotFound(): ReactNode {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl bg-card p-8 text-center shadow-soft">
      <span className="flex size-16 items-center justify-center rounded-pill bg-sunken"><Icon name="info" size={28} /></span>
      <h1 className="text-xl font-bold tracking-tight">Page not found</h1>
      <Link to="/" className="inline-flex min-h-12 items-center rounded-pill bg-brand px-6 font-semibold text-on-brand">Home</Link>
    </div>
  );
}
