import type { ReactNode } from 'react';
import { money } from '../../lib/format';

export interface BigNumberProps {
  value: number;
  /** Dim the cents ("$960" + ".00"). */
  cents?: boolean;
  size?: 'lg' | 'xl';
}

/** Hero-style money with dimmed decimals. */
export function BigNumber({ value, cents = false, size = 'xl' }: BigNumberProps): ReactNode {
  const text = money(value, cents);
  const dot = text.lastIndexOf('.');
  const whole = dot >= 0 ? text.slice(0, dot) : text;
  const dec = dot >= 0 ? text.slice(dot) : '';
  return (
    <span className={`money font-bold tracking-tighter text-ink ${size === 'xl' ? 'text-4xl' : 'text-3xl'}`}>
      {whole}<span className="text-muted">{dec}</span>
    </span>
  );
}
