import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PlanCheckIn, PlanPrediction } from '@shared/plans';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { money, monthYear, shortDate } from '../lib/format';
import { Card, Pill, Skeleton } from '../components/ui';
import { Icon } from '../components/icons';
import { TRACK, TrackPill } from '../components/status';
import { LineChart, monthFromOffset } from '../components/charts';
import { BlockCard } from '../components/blocks/BlockCard';
import { WhyBreakdownView, WhyRowList } from '../components/WhyBreakdownView';
import { ProgressRing } from '../components/visual';
import { ReviewCard } from '../components/plans/ReviewCard';
import { BendCard } from '../components/plans/BendCard';
import { ProgressBar } from '../components/ui';
import { ErrorState } from '../components/States';
import { useToast } from '../components/Toast';
import { BackHeader } from './StrategyDetail';

const CHANCE: Record<NonNullable<PlanPrediction['onTimeChance']>, { label: string; tone: 'positive' | 'caution'; icon: 'check' | 'clock' }> = {
  high: { label: 'On time: likely', tone: 'positive', icon: 'check' },
  medium: { label: 'On time: maybe', tone: 'caution', icon: 'clock' },
  low: { label: 'On time: unlikely', tone: 'caution', icon: 'clock' },
};

function monthRange(low: string | null, high: string | null): string | null {
  if (!low || !high) return null;
  const f = (d: string): string => new Date(`${d}T12:00:00`).toLocaleDateString('en-CA', { month: 'short' });
  return f(low) === f(high) ? f(low) : `${f(low)} – ${f(high)}`;
}

function CheckIn({ c, onAdjust }: { c: PlanCheckIn; onAdjust: () => void }): ReactNode {
  const t = TRACK[c.status];
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-sm font-semibold">{monthYear(c.month)}<span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'inherit' }}><Pill tone={t.tone} icon={t.icon}>{t.label}</Pill></span></span>
            {c.note ? <span className="block truncate text-sm text-muted">{c.note.text}</span> : null}
          </span>
          <Icon name="chevron-right" size={16} className="text-muted transition-transform group-open:rotate-90" />
        </summary>
        <div className="space-y-3 pb-3">
          <WhyBreakdownView why={c.why} fallback={c.note?.text} />
          {c.suggestAdjust ? <button type="button" onClick={onAdjust} className="inline-flex min-h-11 items-center rounded-pill border border-border bg-card px-5 text-sm font-semibold shadow-soft">Adjust plan</button> : null}
        </div>
      </details>
    </li>
  );
}

export function GoalPage(): ReactNode {
  const userId = useRequiredUserId();
  const { goalId = '' } = useParams<{ goalId: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const plan = useApi(() => api.getGoalPlan(userId, goalId), [userId, goalId]);
  const [busy, setBusy] = useState<boolean>(false);
  const p = plan.data;

  const close = async (req: Parameters<typeof api.closeGoal>[2]): Promise<void> => {
    setBusy(true);
    try {
      await api.closeGoal(userId, goalId, req);
      if (req.action === 'close') { toast.show({ message: 'Goal closed.' }); navigate('/plan', { replace: true }); }
      else { toast.show({ message: req.action === 'extend' ? 'Goal extended.' : 'Restarted.' }); plan.reload(); }
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  const replan = async (optionId: string): Promise<void> => {
    setBusy(true);
    try { plan.setData(await api.replanGoal(userId, goalId, { optionId })); toast.show({ message: 'Plan adjusted.' }); }
    catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  const start = p ? (p.strategies[0]?.strategy.startDate ?? p.goal.createdAt.slice(0, 10)) : '';
  const pct = p ? Math.round(Math.min(1, p.pct) * 100) : 0;
  const gapClosed = p?.phaseOne ? (p.phaseOne.closed || p.phaseOne.shortfallAtStart <= 0 ? 1 : Math.max(0, Math.min(1, 1 - p.phaseOne.shortfallNow / p.phaseOne.shortfallAtStart))) : 0;
  const tone = p?.status === 'behind' ? 'caution' : p?.status === 'ahead' ? 'positive' : 'ink';

  return (
    <div className="space-y-4">
      <BackHeader to="/plan" label="Goals" />
      {plan.loading && !p ? <div className="space-y-3"><Skeleton className="h-10 w-3/4" /><Skeleton className="h-40 rounded-3xl" /><Skeleton className="h-48 rounded-3xl" /></div> : null}
      {plan.error ? <ErrorState error={plan.error} onRetry={plan.reload} /> : null}
      {p ? (
        <>
          <header className="space-y-1">
            <h1 className="text-3xl font-bold leading-tight tracking-tight">{p.goal.label}</h1>
            <p className="money text-sm text-muted">{[p.target !== null ? money(p.target) : null, p.goal.targetDate ? `by ${monthYear(p.goal.targetDate)}` : null].filter(Boolean).join(' · ')}</p>
          </header>

          {p.bend ? <BendCard bend={p.bend} busy={busy} onApply={(id) => void replan(id)} /> : null}

          {p.review ? <ReviewCard review={p.review} busy={busy} onAction={(r) => void close(r)} /> : null}

          {p.phase === 'free_up' && p.phaseOne ? (
            <Card as="div" className="space-y-4" aria-label="Step 1: free up money">
              <div className="flex items-center gap-5">
                <ProgressRing value={gapClosed} size={96} stroke={9} tone={p.phaseOne.closed ? 'positive' : 'caution'} onDark={false} label={`${Math.round(gapClosed * 100)}% of the monthly gap closed`}><span className="money text-xl font-bold">{Math.round(gapClosed * 100)}%</span></ProgressRing>
                <div className="space-y-1.5">
                  <p className="text-sm font-semibold text-muted">Step 1 · Free up money</p>
                  <p className="money"><span className="text-3xl font-bold tracking-tight">{money(p.phaseOne.shortfallNow)}</span><span className="block text-sm text-muted">a month still to free up{p.phaseOne.shortfallAtStart > 0 ? ` · started at ${money(p.phaseOne.shortfallAtStart)}` : ''}</span></p>
                </div>
              </div>
              <p className="flex items-center gap-1.5 text-sm font-semibold text-caution"><Icon name="clock" size={16} />Step 2 starts when the gap closes.</p>
              <div className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm">
                <span className="text-muted">Goal so far</span>
                <span className="money font-semibold">{money(p.current)}{p.target !== null ? <span className="font-normal text-muted"> of {money(p.target)}</span> : null}</span>
              </div>
            </Card>
          ) : (
            <Card as="div" className="flex items-center gap-5">
              <ProgressRing value={p.pct} size={96} stroke={9} tone={tone} onDark={false} label={`${pct}% of the goal`}><span className="money text-xl font-bold">{pct}%</span></ProgressRing>
              <div className="space-y-1.5">
                <p className="money"><span className="text-3xl font-bold tracking-tight">{money(p.current)}</span>{p.target !== null ? <span className="block text-sm text-muted">of {money(p.target)}</span> : null}</p>
                <TrackPill status={p.status} />
              </div>
            </Card>
          )}

          {p.buffer ? (
            <Card as="div" className="space-y-2" aria-label="Surprise buffer">
              <div className="flex items-baseline justify-between gap-3"><h2 className="text-base font-bold">Surprise buffer</h2><span className="money text-sm text-muted">{money(p.buffer.monthly)}/mo set aside</span></div>
              <p className="money text-3xl font-bold tracking-tight">{money(p.buffer.balance)}</p>
              <ProgressBar value={p.buffer.monthly > 0 ? p.buffer.balance / (p.buffer.monthly * 3) : 0} label={`Buffer: ${money(p.buffer.balance)}`} />
              <p className="text-xs text-muted">{p.buffer.basis}</p>
            </Card>
          ) : null}

          <BlockCard title="Prediction" aside={p.prediction.onTimeChance ? <Pill tone={CHANCE[p.prediction.onTimeChance].tone} icon={CHANCE[p.prediction.onTimeChance].icon}>{CHANCE[p.prediction.onTimeChance].label}</Pill> : undefined}>
            <div>
              <p className="text-4xl font-bold tracking-tight">{p.prediction.likelyDate ? `Likely ${monthYear(p.prediction.likelyDate)}` : 'Not yet'}</p>
              {monthRange(p.prediction.earlyDate, p.prediction.lateDate) ? <p className="text-sm text-muted">Range {monthRange(p.prediction.earlyDate, p.prediction.lateDate)}</p> : null}
            </div>
            <WhyRowList rows={p.prediction.basis ?? []} />
            <LineChart
              height={190}
              series={[
                { key: 'plan', label: 'Planned', points: p.series.planned.map((s) => ({ x: s.month, y: s.value })), style: 'mutedDashed' },
                { key: 'actual', label: 'Actual', points: p.series.actual.map((s) => ({ x: s.month, y: s.value })), style: 'solid' },
                ...(p.series.predicted.length > 1 ? [{ key: 'pred', label: 'Predicted', points: p.series.predicted.map((s) => ({ x: s.month, y: s.value })), style: 'dashed' as const }] : []),
              ]}
              bands={p.series.predictedLow.length > 1 && p.series.predictedHigh.length > 1 ? [{ key: 'band', label: 'Likely range', points: p.series.predictedLow.map((lo, i) => ({ x: lo.month, low: lo.value, high: p.series.predictedHigh[i]?.value ?? lo.value })) }] : []}
              target={p.target !== null ? { value: p.target, label: `Goal ${money(p.target)}` } : null}
              xLabel={(x) => monthFromOffset(start, x)}
              ariaLabel={`${p.goal.label}: planned, actual and predicted progress`}
            />
          </BlockCard>

          {(p.surprises ?? []).length > 0 ? (
            <Card as="section" aria-labelledby="sp-title" className="space-y-1">
              <h2 id="sp-title" className="text-base font-bold">Surprises so far</h2>
              <ul className="divide-y divide-border">
                {(p.surprises ?? []).map((s) => (
                  <li key={`${s.date}-${s.label}`} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{s.label}</span><span className="block text-xs text-muted">{shortDate(s.date)}{s.coveredByBuffer > 0 ? ` · covered by buffer ${money(s.coveredByBuffer)}` : ''}</span></span>
                    <span className="money shrink-0 text-sm font-bold">{money(s.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {(p.checkIns ?? []).length > 0 ? (
            <Card as="section" aria-labelledby="ci-title" className="space-y-1">
              <h2 id="ci-title" className="text-base font-bold">Check-ins</h2>
              <ul className="divide-y divide-border">
                {(p.checkIns ?? []).map((c) => <CheckIn key={c.month} c={c} onAdjust={() => navigate('/plan/new', { state: { prefill: `Adjust my plan for ${p.goal.label}` } })} />)}
              </ul>
            </Card>
          ) : null}

          {(p.strategies ?? []).length > 0 ? (
            <Card as="section" aria-labelledby="st-title" className="space-y-1">
              <h2 id="st-title" className="text-base font-bold">Strategies in this plan</h2>
              <ul className="divide-y divide-border">
                {(p.strategies ?? []).map((v) => (
                  <li key={v.strategy.id}>
                    <Link to={`/plan/${v.strategy.id}`} className="flex min-h-14 items-center gap-3 py-2">
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{v.strategy.title}</span><span className="money text-xs text-muted">{money(v.strategy.monthlyAmount)} a month</span></span>
                      <TrackPill status={v.progress.status} /><Icon name="chevron-right" size={16} className="text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
