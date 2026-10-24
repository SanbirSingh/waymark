import type { ReactNode } from 'react';
import type { AiText as AiTextValue } from '@shared/api';
import { Icon } from '../icons';
import type { IconName } from '../icons';
import { Block } from '../ui';
import { AiText } from '../AiText';

export interface WidgetCardProps {
  icon: IconName;
  title: string;
  headline: AiTextValue | string;
  status?: ReactNode;
  /** Only the economy widget carries a source line. */
  footnote?: ReactNode;
  /** Everything beyond label + number + one line lives behind a disclosure. */
  details?: ReactNode;
  children?: ReactNode;
}

/** A widget is a plain block: label, the number (children), one short line, optional "Details". */
export function WidgetCard({ icon, title, headline, status, footnote, details, children }: WidgetCardProps): ReactNode {
  return (
    <Block>
      <div className="flex items-center gap-2 text-muted">
        <span className="flex size-8 items-center justify-center rounded-pill bg-sunken text-ink"><Icon name={icon} size={16} /></span>
        <h3 className="flex-1 text-sm font-semibold">{title}</h3>
        {status}
      </div>
      {children}
      <AiText as="p" text={headline} className="text-base font-medium leading-snug" />
      {details ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Details</summary>
          <div className="space-y-3 pb-1">{details}</div>
        </details>
      ) : null}
      {footnote ? <p className="text-xs text-muted">{footnote}</p> : null}
    </Block>
  );
}
