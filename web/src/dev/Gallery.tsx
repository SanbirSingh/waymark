import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { BarList, Donut, LineChart, MonthBars, ProgressLine } from '../components/charts';
import { FitCheckBadge, PeerOutcomesView, PlanVsActualView, ProjectionView, ScoutBlockView, StrategySteps } from '../components/blocks';
import { BlockCard } from '../components/blocks/BlockCard';
import { money } from '../lib/format';
import * as fx from './fixtures';

type Theme = 'light' | 'dark';

function readTheme(): Theme {
  return new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light';
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section className="space-y-3">
      <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
      {children}
    </section>
  );
}

/** Dev-only page: every chart and block with fixtures. Route suggestion: /dev/gallery (?theme=dark). */
export function Gallery(): ReactNode {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    const el = document.documentElement;
    el.classList.remove('light', 'dark');
    el.classList.add(theme);
  }, [theme]);

  const g = fx.spendingBreakdown.groups;
  return (
    <main className="mx-auto max-w-[430px] space-y-6 bg-surface px-4 pb-16 pt-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Charts gallery</h1>
        <button type="button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} className="min-h-11 rounded-pill border border-border-strong bg-card px-4 text-sm font-semibold text-ink">
          {theme === 'light' ? 'Dark' : 'Light'}
        </button>
      </header>

      <Section title="Scout blocks">
        {fx.allBlocks.map((b) => (
          <div key={b.id} id={b.id}><ScoutBlockView block={b.block} onRespondSuggestion={() => undefined} /></div>
        ))}
      </Section>

      <Section title="Strategy details">
        <BlockCard title="Steps"><StrategySteps steps={fx.steps} /></BlockCard>
        <BlockCard title="People who tried this (68%)"><PeerOutcomesView peers={fx.peersHigh} /></BlockCard>
        <BlockCard title="People who tried this (38%)"><PeerOutcomesView peers={fx.peersLow} /></BlockCard>
        <BlockCard title="What this does for you"><ProjectionView projection={fx.projection} /></BlockCard>
        <BlockCard title="Fit check">
          <div className="space-y-4">
            <FitCheckBadge fit={fx.fitFits} /><FitCheckBadge fit={fx.fitStretch} /><FitCheckBadge fit={fx.fitTooMuch} />
          </div>
        </BlockCard>
        <BlockCard title="Plan vs actual"><PlanVsActualView {...fx.planVsActual} /></BlockCard>
      </Section>

      <Section title="Primitives">
        <BlockCard title="BarList">
          <BarList
            rows={g.slice(0, 5).map((r, i) => ({ key: r.group, label: r.label, value: r.monthly, shareText: `${Math.round(r.share * 100)}%`, highlight: i === 1, change: r.changePct === null ? null : { text: `${r.changePct > 0 ? '+' : ''}${r.changePct}%`, direction: r.changePct > 0 ? 'up' : r.changePct < 0 ? 'down' : 'flat', tone: r.changePct >= 10 ? 'caution' : 'muted' } }))}
            formatValue={money} ariaLabel="Spending by group"
          />
        </BlockCard>
        <BlockCard title="Donut (8 groups folds to 6)">
          <Donut segments={g.map((r) => ({ key: r.group, label: r.label, value: r.monthly }))} highlightKey="food" centerPrimary="$3,860" centerSecondary="a month" formatValue={money} ariaLabel="Spending share by group" />
        </BlockCard>
        <BlockCard title="LineChart (1 series)">
          <LineChart series={[{ key: 'a', label: 'Delivery', style: 'solid', points: fx.categoryTrend.points.map((p, i) => ({ x: i, y: p.amount })) }]} xLabel={(x) => ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'][x] ?? ''} formatY={money} ariaLabel="Delivery by month" height={140} />
        </BlockCard>
        <BlockCard title="MonthBars"><MonthBars points={fx.cashflow.points} formatValue={money} ariaLabel="Income vs spend" /></BlockCard>
        <BlockCard title="ProgressLine">
          <div className="space-y-4">
            <ProgressLine value={0.13} ariaLabel="13%" />
            <ProgressLine value={0.6} target={0.75} ariaLabel="60% with a target tick" />
            <ProgressLine value={0.2} from={0.55} band={{ from: 0.5, to: 1 }} ariaLabel="before and after, with range" />
          </div>
        </BlockCard>
      </Section>
    </main>
  );
}
