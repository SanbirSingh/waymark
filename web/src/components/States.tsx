import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './icons';
import type { IconName } from './icons';
import { Button, Card } from './ui';
import type { ApiError } from '../api/client';

export function ErrorState({ error, onRetry }: { error: ApiError | Error; onRetry: () => void }): ReactNode {
  return (
    <Card as="div" className="flex flex-col items-center gap-3 text-center" aria-label="Error">
      <span className="flex size-16 items-center justify-center rounded-pill bg-sunken text-caution"><Icon name="alert" size={28} /></span>
      <p role="alert" className="text-base font-semibold">{error.message}</p>
      <Button variant="secondary" onClick={onRetry}>Retry</Button>
    </Card>
  );
}

export interface EmptyStateProps {
  icon: IconName;
  title: string;
  body?: string;
  actionLabel?: string;
  to?: string;
  onAction?: () => void;
}

/** One soft circle with an icon, one line, one primary action. */
export function EmptyState({ icon, title, body, actionLabel, to, onAction }: EmptyStateProps): ReactNode {
  return (
    <Card as="div" className="flex flex-col items-center gap-3 py-8 text-center">
      <span className="flex size-16 items-center justify-center rounded-pill bg-sunken shadow-soft"><Icon name={icon} size={28} /></span>
      <p className="text-lg font-bold tracking-tight">{title}</p>
      {body ? <p className="text-sm text-muted">{body}</p> : null}
      {actionLabel && to ? <Link to={to} className="mt-1 inline-flex min-h-12 items-center rounded-pill bg-brand px-6 font-semibold text-on-brand">{actionLabel}</Link> : null}
      {actionLabel && onAction ? <Button className="mt-1" onClick={onAction}>{actionLabel}</Button> : null}
    </Card>
  );
}
