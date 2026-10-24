import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';

/** "$960.00" with the decimals dimmed, like the reference wallet number. */
export function BigMoney({ value, className = 'text-4xl' }: { value: number; className?: string }): ReactNode {
  const abs = Math.abs(value);
  const hasCents = Math.abs(abs - Math.round(abs)) >= 0.005;
  const sign = value < 0 ? '\u2212' : '';
  const fmt = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: hasCents ? 2 : 0, maximumFractionDigits: hasCents ? 2 : 0 });
  const text = fmt.format(abs);
  const dot = hasCents ? text.lastIndexOf('.') : -1;
  return (
    <span className={`money whitespace-nowrap font-bold tracking-tight ${className}`}>
      {sign}{dot >= 0 ? text.slice(0, dot) : text}{dot >= 0 ? <span className="text-muted">{text.slice(dot)}</span> : null}
    </span>
  );
}

export type RingTone = 'on-hero' | 'hero-caution' | 'hero-positive' | 'ink' | 'caution' | 'positive';
const RING_STROKE: Record<RingTone, string> = {
  'on-hero': 'stroke-on-hero', 'hero-caution': 'stroke-hero-caution', 'hero-positive': 'stroke-hero-positive',
  ink: 'stroke-ink', caution: 'stroke-caution', positive: 'stroke-positive',
};

export interface ProgressRingProps {
  value: number;           // 0..1
  size?: number;
  stroke?: number;
  tone?: RingTone;
  onDark?: boolean;
  label: string;
  children?: ReactNode;
}

/** Donut progress ring; the arc animates in once on mount. */
export function ProgressRing({ value, size = 88, stroke = 8, tone = 'on-hero', onDark = true, label, children }: ProgressRingProps): ReactNode {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [on, setOn] = useState<boolean>(false);
  useEffect(() => { const id = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(id); }, []);
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className={onDark ? 'stroke-hero-track' : 'stroke-border'} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c}
          strokeDashoffset={on ? c * (1 - v) : c} className={RING_STROKE[tone]} style={{ transition: 'stroke-dashoffset 900ms var(--ease-calm)' }} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

export function StatTile({ label, icon, value, sub, chip }: { label: string; icon: IconName; value: ReactNode; sub?: string; chip?: ReactNode }): ReactNode {
  return (
    <div className="animate-rise space-y-2 rounded-3xl bg-card p-4 shadow-soft">
      <p className="flex items-center gap-1.5 text-sm font-medium text-muted"><Icon name={icon} size={16} />{label}</p>
      <p className="text-3xl font-bold tracking-tight money">{value}</p>
      <div className="flex items-center gap-2 text-xs text-muted">{chip}{sub ? <span>{sub}</span> : null}</div>
    </div>
  );
}

export function IconButton({ icon, label, onClick, dark }: { icon: IconName; label: string; onClick?: () => void; dark?: boolean }): ReactNode {
  return (
    <button type="button" onClick={onClick} aria-label={label}
      className={`flex size-11 shrink-0 items-center justify-center rounded-pill ${dark ? 'bg-on-hero/10 text-on-hero' : 'bg-sunken text-ink'}`}>
      <Icon name={icon} size={20} />
    </button>
  );
}

export function Avatar({ name, size = 'size-11' }: { name: string; size?: string }): ReactNode {
  return <span aria-hidden="true" className={`flex ${size} shrink-0 items-center justify-center rounded-pill bg-brand text-base font-bold text-on-brand`}>{name.trim().charAt(0).toUpperCase()}</span>;
}

/** Round icon + title + muted subline + amount (and status) on the right. With `onClick` the whole row is a button. */
export function ListRow({ icon, title, sub, right, rightSub, rightTone, onClick }: { icon: IconName; title: string; sub?: string; right?: ReactNode; rightSub?: string; rightTone?: 'positive' | 'caution' | 'negative'; onClick?: () => void }): ReactNode {
  const tone = rightTone === 'positive' ? 'text-positive' : rightTone === 'caution' ? 'text-caution' : rightTone === 'negative' ? 'text-negative' : 'text-muted';
  const body = (
    <>
      <span className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sunken text-ink"><Icon name={icon} size={20} /></span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-base font-semibold">{title}</span>
        {sub ? <span className="block truncate text-sm text-muted">{sub}</span> : null}
      </span>
      <span className="shrink-0 text-right">
        <span className="money block text-base font-bold">{right}</span>
        {rightSub ? <span className={`block text-xs font-semibold ${tone}`}>{rightSub}</span> : null}
      </span>
    </>
  );
  return (
    <li>
      {onClick
        ? <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 py-2">{body}</button>
        : <div className="flex min-h-14 items-center gap-3 py-2">{body}</div>}
    </li>
  );
}

export interface SegmentedProps<T extends string> {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}

/** Segmented tabs: black active pill, grey inactive. */
export function Segmented<T extends string>({ value, options, onChange, label }: SegmentedProps<T>): ReactNode {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-pill bg-card p-1 shadow-soft">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-11 flex-1 rounded-pill px-3 text-sm font-semibold ${value === o.value ? 'bg-brand text-on-brand' : 'text-muted'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
