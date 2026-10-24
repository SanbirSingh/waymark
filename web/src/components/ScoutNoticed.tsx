import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AiText } from '@shared/api';
import type { TrendSignal } from '@shared/insights';
import { isBadTrend } from '../lib/trends';
import { Icon } from './icons';
import { Card } from './ui';
import { Sparkline } from './Sparkline';
import { ScoutMark } from './scout/ScoutMark';

/** "Scout noticed": the weekly note plus up to three mini trend rows. */
export function ScoutNoticed({ note, trends: rawTrends }: { note: AiText | null | undefined; trends: TrendSignal[] | null | undefined }): ReactNode {
  const trends = (rawTrends ?? []).filter((t) => Array.isArray(t.points));
  if (!note && trends.length === 0) return null;
  return (
    <Card as="div" className="space-y-3" aria-label="Scout noticed">
      <div className="flex items-center gap-2"><ScoutMark /><h2 className="text-base font-bold tracking-tight">Scout noticed</h2></div>
      {note ? <p className="text-base">{note.text}</p> : null}
      {trends.length > 0 ? (
        <ul className="divide-y divide-border">
          {trends.slice(0, 3).map((t) => {
            const bad = isBadTrend(t);
            return (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{t.subject.label}</span>
                  <span className={`flex items-center gap-1 text-xs ${bad ? 'font-semibold text-caution' : 'text-muted'}`}>{bad ? <Icon name="alert" size={12} /> : null}<span className="truncate">{t.headline}</span></span>
                </span>
                <Sparkline values={t.points.map((p) => p.value)} bad={bad} label={`${t.subject.label}: ${t.headline}`} width={72} height={24} />
              </li>
            );
          })}
        </ul>
      ) : null}
      <Link to="/trends" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold underline underline-offset-4">See trends<Icon name="chevron-right" size={16} /></Link>
    </Card>
  );
}
