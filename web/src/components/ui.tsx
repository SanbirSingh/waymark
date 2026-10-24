import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';

type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  full?: boolean;
  icon?: IconName;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-on-brand border border-brand',
  secondary: 'bg-card text-ink border border-border shadow-soft',
  ghost: 'bg-transparent text-ink border border-transparent underline underline-offset-4',
};

export function Button({ variant = 'primary', full, icon, className, children, type = 'button', ...rest }: ButtonProps): ReactNode {
  return (
    <button
      type={type}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-pill px-5 text-base font-semibold transition-opacity disabled:opacity-40 ${VARIANTS[variant]} ${full ? 'w-full' : ''} ${className ?? ''}`}
      {...rest}
    >
      {icon ? <Icon name={icon} size={20} /> : null}
      {children}
    </button>
  );
}

/** Boxed group. Use only where it groups an action (e.g. a suggestion); lists use hairlines instead. */
export function Card({ children, className, as: Tag = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'li' | 'article'; 'aria-label'?: string; 'aria-labelledby'?: string }): ReactNode {
  return (
    <Tag className={`rounded-3xl bg-card p-5 shadow-soft animate-rise ${className ?? ''}`} {...rest}>
      {children}
    </Tag>
  );
}

/** Plain content block separated from the next by a hairline. */
export function Block({ children, className, ...rest }: { children: ReactNode; className?: string; 'aria-label'?: string; 'aria-labelledby'?: string }): ReactNode {
  return <section className={`animate-rise space-y-3 rounded-3xl bg-card p-5 shadow-soft ${className ?? ''}`} {...rest}>{children}</section>;
}

export type Tone = 'positive' | 'caution' | 'negative' | 'muted';
const TONE_TEXT: Record<Tone, string> = { positive: 'text-positive', caution: 'text-caution', negative: 'text-negative', muted: 'text-muted' };

/**
 * Status: coloured icon + label, no background (colour is never the only signal).
 * Tone `muted` renders a neutral hairline tag instead.
 */
export function Pill({ tone, icon, children, className }: { tone: Tone; icon?: IconName; children: ReactNode; className?: string }): ReactNode {
  if (tone === 'muted') {
    return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border border-border px-2.5 py-0.5 text-xs font-medium text-muted ${className ?? ''}`}>{children}</span>;
  }
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-semibold ${TONE_TEXT[tone]} ${className ?? ''}`}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </span>
  );
}

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
}
export function Chip({ selected, className, children, type = 'button', ...rest }: ChipProps): ReactNode {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-pill border px-4 text-sm font-semibold ${selected ? 'border-brand bg-brand text-on-brand' : 'border-border bg-card text-ink shadow-soft'} ${className ?? ''}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Skeleton({ className }: { className: string }): ReactNode {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function SectionTitle({ children, id }: { children: ReactNode; id?: string }): ReactNode {
  return <h2 id={id} className="text-xl font-bold tracking-tight">{children}</h2>;
}

export type BarTone = 'ink' | 'caution' | 'positive' | 'negative';
const BAR_FILL: Record<BarTone, string> = { ink: 'bg-bar-1', caution: 'bg-caution', positive: 'bg-positive', negative: 'bg-negative' };

export function ProgressBar({ value, label, tone = 'ink' }: { value: number; label: string; tone?: BarTone }): ReactNode {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="h-1.5 w-full overflow-hidden rounded-pill bg-border">
      <div className={`h-full rounded-pill ${BAR_FILL[tone]}`} style={{ width: `${pct}%`, transition: 'width 400ms var(--ease-calm)' }} />
    </div>
  );
}

export interface MoneyInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  large?: boolean;
  placeholder?: string;
  hideLabel?: boolean;
  autoFocus?: boolean;
  suffix?: string;
  invalid?: boolean;
}

/** Text input with a $ prefix and a decimal keyboard. */
export function MoneyInput({ id, label, value, onChange, large, placeholder = '0', hideLabel, autoFocus, suffix, invalid }: MoneyInputProps): ReactNode {
  return (
    <div>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'mb-1 block text-sm font-medium text-muted'}>{label}</label>
      <div className={`flex items-center gap-1 rounded-2xl border bg-card px-4 focus-within:outline-2 focus-within:outline-ink ${invalid ? 'border-negative' : 'border-border-strong'}`}>
        <span className={`money font-semibold text-muted ${large ? 'text-3xl' : 'text-lg'}`} aria-hidden="true">$</span>
        <input
          id={id} aria-invalid={invalid ? true : undefined} inputMode="decimal" autoComplete="off" autoFocus={autoFocus} placeholder={placeholder} value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ''))}
          className={`money min-h-12 w-full min-w-0 bg-transparent font-semibold tracking-tight outline-none placeholder:text-muted ${large ? 'text-3xl' : 'text-lg'}`}
        />
        {suffix ? <span className="shrink-0 text-sm text-muted">{suffix}</span> : null}
      </div>
    </div>
  );
}

export const inputClass = 'min-h-12 w-full rounded-2xl border border-border-strong bg-card px-4 text-base text-ink placeholder:text-muted';
