import type { ReactNode } from 'react';

const BUBBLE = 'M57 8 C80 8 98 26 98 49 C98 72 80 90 57 90 H36 L18 104 V49 C18 26 34 8 57 8 Z';
const SMILE = 'M40 52 Q58 69 76 52';
/** The Marigold dot sits to one side, above the left end of the smile, so it reads as an eye. */
const EYE = { cx: 46, cy: 33, r: 8 };

/**
 * Luca's mark: the speech bubble with a smile and a Marigold eye to one side.
 * `iconSize` is kept for older callers; the mark fills the `size` box. Below 24px the coin is dropped.
 */
export function ScoutMark({ size = 'size-7', iconSize }: { size?: string; iconSize?: number }): ReactNode {
  const small = iconSize !== undefined && iconSize < 14;
  return (
    <svg aria-hidden="true" viewBox="0 0 116 112" className={`${size} shrink-0`}>
      <path d={BUBBLE} className="fill-brand" />
      <path d={SMILE} strokeWidth={small ? 10 : 8} strokeLinecap="round" fill="none" className="stroke-on-brand" />
      {small ? null : <circle {...EYE} className="fill-marigold" />}
    </svg>
  );
}

/** "ask luca" lockup (Marigold "ask" is logo-only; never use Marigold for text elsewhere on light). `reversed` = for the Royal Blue hero. */
export function LucaLogo({ reversed = false, className }: { reversed?: boolean; className?: string }): ReactNode {
  return (
    <span role="img" aria-label="Ask Luca" className={`inline-flex items-center gap-2.5 ${className ?? ''}`}>
      <svg aria-hidden="true" viewBox="0 0 116 112" className="h-8 w-8 shrink-0">
        <path d={BUBBLE} className={reversed ? 'fill-on-hero' : 'fill-brand'} />
        <path d={SMILE} strokeWidth={8} strokeLinecap="round" fill="none" className={reversed ? 'stroke-hero' : 'stroke-on-brand'} />
        <circle {...EYE} className={reversed ? 'fill-hero' : 'fill-marigold'} />
      </svg>
      <span aria-hidden="true" className="text-2xl leading-none tracking-tight">
        <span className="font-bold text-marigold">ask</span>{' '}
        <span className={`font-extrabold ${reversed ? 'text-on-hero' : 'text-brand'}`}>luca</span>
      </span>
    </span>
  );
}
