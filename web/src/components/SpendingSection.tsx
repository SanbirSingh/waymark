import { useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { money } from '../lib/format';
import { categoryIcon } from './icons';
import { BarList, Donut } from './charts';
import { Card, Skeleton } from './ui';
import { Segmented } from './visual';
import { ErrorState } from './States';

type Months = '1' | '3';
/** Fixed or non-spending groups are never "the one to look at first". */
const NOT_FLEXIBLE: readonly string[] = ['income', 'housing', 'debt', 'bills', 'savings'];

/** "Where your money goes": donut by group, the biggest flexible group highlighted; tap a group for its categories. */
export function SpendingSection({ userId }: { userId: string }): ReactNode {
  const [months, setMonths] = useState<Months>('1');
  const [picked, setPicked] = useState<string | null>(null);
  const spending = useApi(() => api.getSpending(userId, Number(months)), [userId, months]);
  const s = spending.data;

  const flexible = s?.groups.filter((g) => !NOT_FLEXIBLE.includes(g.group)) ?? [];
  const biggest = [...flexible].sort((a, b) => b.monthly - a.monthly)[0] ?? s?.groups[0];
  const activeKey = picked && s?.groups.some((g) => g.group === picked) ? picked : (biggest?.group ?? null);
  const active = s?.groups.find((g) => g.group === activeKey);
  const total = s?.groups.reduce((t, g) => t + g.monthly, 0) ?? 0;

  return (
    <section aria-labelledby="where-title" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="where-title" className="text-xl font-bold tracking-tight">Where your money goes</h2>
        <div className="w-32 shrink-0"><Segmented label="Period" value={months} onChange={(v) => { setMonths(v); setPicked(null); }} options={[{ value: '1', label: '1 mo' }, { value: '3', label: '3 mo' }]} /></div>
      </div>
      {spending.loading && !s ? <Skeleton className="h-56 rounded-3xl" /> : null}
      {spending.error ? <ErrorState error={spending.error} onRetry={spending.reload} /> : null}
      {s && s.groups.length > 0 ? (
        <Card as="div" className="space-y-4">
          <Donut
            segments={s.groups.map((g) => ({ key: g.group, label: g.label, value: g.monthly }))}
            highlightKey={activeKey} centerPrimary={money(total)} centerSecondary="a month" formatValue={money}
            ariaLabel={`Monthly spending by group, ${money(total)} in total`} size={124}
          />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Spending groups">
            {s.groups.map((g) => (
              <button key={g.group} type="button" aria-pressed={activeKey === g.group} onClick={() => setPicked(g.group)}
                className={`min-h-10 rounded-pill px-4 text-sm font-semibold ${activeKey === g.group ? 'bg-brand text-on-brand' : 'bg-sunken text-ink'}`}>{g.label}</button>
            ))}
          </div>
          {active ? (
            <BarList
              ariaLabel={`${active.label} by category`} formatValue={money}
              rows={active.categories.map((c, i) => ({ key: c.category, label: c.label, value: c.monthly, icon: categoryIcon(c.category), highlight: i === 0 }))}
            />
          ) : null}
        </Card>
      ) : null}
      {s && s.groups.length === 0 ? <p className="text-sm text-muted">Nothing logged in this period yet.</p> : null}
    </section>
  );
}
