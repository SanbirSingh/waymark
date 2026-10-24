import type { ReactNode } from 'react';
import type { PeerComparisonWidget } from '@shared/types';
import type { AiText } from '@shared/api';
import { money } from '../../lib/format';
import { Icon } from '../icons';
import { WidgetCard } from './WidgetCard';
import { BigMoney } from '../visual';

interface PairProps { label: string; you: number; peers: number | null }

function Pair({ label, you, peers }: PairProps): ReactNode {
  const max = Math.max(1, Math.abs(you), Math.abs(peers ?? 0));
  const w = (n: number): string => `${(Math.max(0, n) / max) * 100}%`;
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-muted">{label}</p>
      <div>
        <div className="money flex justify-between text-sm"><span>You</span><span className="font-semibold">{money(you)}</span></div>
        <div className="h-1.5 rounded-pill bg-border"><div className="h-full rounded-pill bg-bar-1" style={{ width: w(you) }} /></div>
      </div>
      {peers !== null ? (
        <div>
          <div className="money flex justify-between text-sm"><span className="text-muted">People your age</span><span className="font-semibold">{money(peers)}</span></div>
          <div className="h-1.5 rounded-pill bg-border"><div className="h-full rounded-pill bg-bar-2" style={{ width: w(peers) }} /></div>
        </div>
      ) : null}
    </div>
  );
}

export function PeerComparison({ data, headline }: { data: PeerComparisonWidget; headline: AiText | string }): ReactNode {
  return (
    <WidgetCard icon="users" title="People like you" headline={headline}
      details={(
        <>
          {data.strengths.length > 0 ? (
            <ul className="space-y-1.5">
              {data.strengths.map((s) => <li key={s} className="flex gap-2 text-sm"><Icon name="check" size={18} className="mt-0.5 text-positive" /><span>{s}</span></li>)}
            </ul>
          ) : null}
          {data.nextStep ? <p className="text-sm"><span className="font-semibold">One step ahead: </span><span className="text-muted">{data.nextStep}</span></p> : null}
          <Pair label="Net worth" you={data.userNetWorth} peers={data.peerMedianNetWorth} />
          <Pair label="Debt" you={data.userDebt} peers={data.peerMedianDebt} />
          <p className="text-xs text-muted">Statistics Canada, {data.refYear}</p>
        </>
      )}>
      <p className="flex items-baseline gap-2">
        <BigMoney value={data.userNetWorth} />
        <span className="text-base text-muted">{data.peerMedianNetWorth !== null ? `vs ${money(data.peerMedianNetWorth)} typical` : 'net worth'}</span>
      </p>
    </WidgetCard>
  );
}
