import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { TrendSignal } from '@shared/insights';
import { isBadTrend } from '../lib/trends';
import { Icon } from './icons';
import { Card } from './ui';
import { Sparkline } from './Sparkline';
import { ScoutMark } from './scout/ScoutMark';

const asOfFormat = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric' });

/** "Scout noticed": the top three trends as graphs, each with one short caption. No paragraph. */
export function ScoutNoticed({ trends: rawTrends }: { trends: TrendSignal[] | null | undefined }): ReactNode {
  const trends = (rawTrends ?? []).filter((t) => Array.isArray(t.points) && t.points.length >= 2).slice(0, 3);
  if (trends.length === 0) return null;
  return (
    <Card as="div" className="space-y-4" aria-label="Scout noticed">
      <div className="flex items-center gap-2"><ScoutMark /><h2 className="text-base font-bold tracking-tight">Scout noticed</h2></div>
      <ul className="divide-y divide-border">
        {trends.map((t) => {
          const bad = isBadTrend(t);
          return (
            <li key={t.id} className="space-y-2 py-3.5 first:pt-0 last:pb-0">
              <Sparkline values={t.points.map((p) => p.value)} bad={bad} label={`${t.subject.label}: ${t.headline}`} width={300} height={26} fluid />
              <p className="flex items-center gap-1.5 text-sm">
                <span className="font-semibold">{t.subject.label}</span>
                <span className={`flex min-w-0 items-center gap-1 ${bad ? 'font-semibold text-caution' : 'text-muted'}`}>
                  {bad ? <Icon name="alert" size={12} className="shrink-0" /> : null}<span className="truncate">{t.headline}</span>
                </span>
              </p>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
        <span>As of today, {asOfFormat.format(new Date())}</span>
        <Link to="/trends" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-ink underline underline-offset-4">See trends<Icon name="chevron-right" size={16} /></Link>
      </div>
    </Card>
  );
}
