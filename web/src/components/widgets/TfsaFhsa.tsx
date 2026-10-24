import type { ReactNode } from 'react';
import type { TfsaFhsaWidget } from '@shared/types';
import type { AiText } from '@shared/api';
import { money } from '../../lib/format';
import { WidgetCard } from './WidgetCard';
import { BigMoney } from '../visual';

const NAME: Record<TfsaFhsaWidget['focus'], string> = { tfsa: 'TFSA', fhsa: 'FHSA', rrsp: 'RRSP' };

export function TfsaFhsa({ data, headline }: { data: TfsaFhsaWidget; headline: AiText | string }): ReactNode {
  return (
    <WidgetCard icon="landmark" title={NAME[data.focus]} headline={headline}
      details={<p className="text-sm text-muted">{data.note} Limits change; check the current figure before you contribute.</p>}>
      <p className="flex items-baseline gap-2">
        <BigMoney value={data.annualLimit} />
        <span className="text-base text-muted">{data.hasAccount && data.balance !== null ? `limit · ${money(data.balance)} in yours` : 'yearly limit'}</span>
      </p>
    </WidgetCard>
  );
}
