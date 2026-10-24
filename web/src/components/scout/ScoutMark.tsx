import type { ReactNode } from 'react';
import { Icon } from '../icons';

/** Scout's round mark: a monochrome circle with a sparkle. */
export function ScoutMark({ size = 'size-7', iconSize = 14 }: { size?: string; iconSize?: number }): ReactNode {
  return (
    <span aria-hidden="true" className={`flex ${size} shrink-0 items-center justify-center rounded-pill bg-brand text-on-brand`}>
      <Icon name="sparkles" size={iconSize} />
    </span>
  );
}
