// Goal plans end to end on a seeded throwaway DB: draft → adjust → accept → goal plan view, check-ins,
// close/extend/restart. AI is off and AI paths use FakeProviders, so the Claude CLI never runs.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AiRequest } from '../ai/provider.ts';

const dir = mkdtempSync(join(tmpdir(), 'waymark-plans-'));
process.env.WAYMARK_DB_PATH = join(dir, 'test.db');
process.env.WAYMARK_AI = 'off';

const { db, sqlite } = await import('../db/client.ts');
const { runMigrations } = await import('../db/migrator.ts');
runMigrations(sqlite);
const { seed } = await import('../db/seed.ts');
seed(db);
const { FakeProvider, failing } = await import('../ai/fakeProvider.ts');
const plans = await import('./plans.ts');
const { addDays, addMonths } = await import('../engine/dates.ts');
const { today } = await import('./context.ts');

const JORDAN = 'demo-still-broke';
const PRIYA = 'demo-new-grad';
const MEI = 'demo-cash-heavy';

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const count = (sql: string, ...args: string[]): number => (sqlite.prepare(sql).get(...args) as { c: number }).c;

/** Answers every note task with a fixed sentence and counts calls per task (never parses turns). */
function noteProvider(): { provider: InstanceType<typeof FakeProvider>; tasks: string[] } {
  const tasks: string[] = [];
  const provider = new FakeProvider((req: AiRequest<unknown>) => {
    tasks.push(req.task);
    return req.task === 'plan_turn' ? null : { text: 'Steady month, nice work.' };
  });
  return { provider, tasks };
}

describe('plan draft chat', () => {
  it('Jordan: goal → "don\'t cut delivery" → accept the balanced one', async () => {
    const off = failing();
    const t1 = await plans.draftTurn(JORDAN, 'Save $1,000 for an emergency fund by March', null, off);
    expect(t1.goal).toMatchObject({ kind: 'emergency_fund', targetAmount: 1000 });
    expect(t1.messages.map((m) => m.role)).toEqual(['user', 'scout']);
    expect(t1.options.length).toBeLessThanOrEqual(3);
    if (t1.options.length > 0) expect(t1.options.filter((o) => o.recommended)).toHaveLength(1);
    expect(t1.followUps.length).toBeLessThanOrEqual(3);
    expect(t1.reply.source).toBe('fallback');
    expect(t1.acceptedGoalId).toBeNull();

    const t2 = await plans.draftTurn(JORDAN, "I don't want to cut delivery", t1.draftId, off);
    expect(t2.constraints.avoidCategories).toContain('food_delivery');
    for (const o of t2.options) expect(o.components.some((c) => c.category === 'food_delivery')).toBe(false);
    expect(t2.messages).toHaveLength(4);

    const t3 = await plans.draftTurn(JORDAN, "let's do the balanced one", t1.draftId, off);
    const draftRow = sqlite.prepare('SELECT status, goal_id AS goalId FROM plan_drafts WHERE id = ?').get(t1.draftId) as { status: string; goalId: string | null };
    if (t2.options.length === 0) {
      expect(draftRow.status).toBe('open');
      return;
    }
    expect(draftRow.status).toBe('accepted');
    expect(t3.followUps).toEqual(['Show my plan']);
    const goalId = draftRow.goalId ?? '';
    expect(t3.acceptedGoalId).toBe(goalId);
    expect(count('SELECT COUNT(*) AS c FROM strategies WHERE goal_id = ?', goalId)).toBeGreaterThan(0);
    expect(count("SELECT COUNT(*) AS c FROM events WHERE type = 'plan_accepted' AND user_id = ?", JORDAN)).toBe(1);
    // A further turn on an accepted draft is refused; accepting again is idempotent.
    await expect(plans.draftTurn(JORDAN, 'make it faster', t1.draftId, off)).rejects.toMatchObject({ status: 409 });
    const again = await plans.acceptDraft(JORDAN, t1.draftId, t2.options[0]?.id ?? '', off);
    expect(again.goal.id).toBe(goalId);
  });

  it('a draft id from another user is a 404', async () => {
    const t1 = await plans.draftTurn(PRIYA, 'Save $3,000 for a trip by June', null, failing());
    await expect(plans.draftTurn(JORDAN, 'faster', t1.draftId, failing())).rejects.toMatchObject({ status: 404 });
    await expect(plans.acceptDraft(JORDAN, t1.draftId, 'opt-balanced', failing())).rejects.toMatchObject({ status: 404 });
  });
});

describe('guided plan chat (one question per step)', () => {
  it('asks for a date when none is given; "No rush" moves on to the pace step', async () => {
    const t1 = await plans.draftTurn(PRIYA, 'Save $3,000 for a trip', null, failing());
    expect(t1.step).toBe('date');
    expect(t1.options).toEqual([]);
    expect(t1.reality).toBeNull();
    expect(t1.reply.text).toMatch(/When do you need/);
    expect(t1.followUps).toEqual(['In 6 months', 'In a year', 'No rush']);
    const t2 = await plans.draftTurn(PRIYA, 'No rush', t1.draftId, failing());
    expect(t2.step).toBe('pace');
    expect(t2.constraints.noDeadline).toBe(true);
    expect(t2.options.length).toBeGreaterThan(0);
    expect(t2.reality?.meetsDate).toBeNull();
    expect(t2.reply.text).toMatch(/How fast/);
  });

  it('car in the next 5 months: tidy name, honest reality check, insights that free money', async () => {
    const t1 = await plans.draftTurn(PRIYA, 'i want to buy a car in the next 5 months help me plan it', null, failing());
    expect(t1.step).toBe('amount');
    expect(t1.goal?.label).toBe('Buy a car');
    const t2 = await plans.draftTurn(PRIYA, 'about $7000', t1.draftId, failing());
    expect(t2.step).toBe('pace');
    expect(t2.reality?.neededMonthly).toBe(1400);
    expect(t2.reality?.meetsDate).toBe(false);
    expect(t2.reply.text).toMatch(/\$7,000 by \w{3} \d{4} needs \$1,400 a month/);
    expect(t2.insights.length).toBeGreaterThan(0);
    expect(t2.insights.length).toBeLessThanOrEqual(3);
    expect(t2.insights.every((i) => i.frees > 0 && i.title.length <= 40)).toBe(true);
    expect(t2.followUps.some((f) => /^By \w{3} \d{4}$/.test(f))).toBe(true);
  });

  it('tidyGoalLabel drops the ask and the timeframe', () => {
    expect(plans.tidyGoalLabel('I want to buy a car in the next 5 months')).toBe('Buy a car');
    expect(plans.tidyGoalLabel("I'd like to save for a trip by June")).toBe('Save for a trip');
    expect(plans.tidyGoalLabel('Pay off my credit card')).toBe('Pay off my credit card');
  });
});

describe('two-phase plans (spending above income)', () => {
  it('passes twoPhase facts to the reply and words Step 1 / Step 2 in the fallback', async () => {
    const prompts: string[] = [];
    const provider = new FakeProvider((req: AiRequest<unknown>) => {
      if (req.task === 'plan_reply') prompts.push(req.prompt);
      return null;
    });
    const t1 = await plans.draftTurn(PRIYA, 'Save $3,000 for a trip by June', null, provider);
    const rec = t1.options.find((o) => o.recommended);
    expect(rec?.phaseOne).not.toBeNull();
    expect(rec?.monthlyTotal).toBe(rec?.phaseOne?.step2Monthly);
    // Guided flow: the first reply is the reality check + "how fast?", not a plan.
    expect(t1.step).toBe('pace');
    expect(t1.reality?.freeNow).toBeLessThan(0);
    expect(t1.reply.text).toMatch(/short right now.*How fast/);
    expect(t1.acceptedGoalId).toBeNull();
    // Picking a plan words the two steps.
    const t2 = await plans.draftTurn(PRIYA, "let's do the balanced one", t1.draftId, provider);
    expect(t2.step).toBe('started');
    expect(t2.reply.text).toMatch(/Step 1.*Step 2/);
    expect(prompts.join('\n')).toMatch(/twoPhase/);
    expect(prompts.join('\n')).toMatch(/step2Monthly/);
  });
});

describe('money already set aside (Mei)', () => {
  it('a trip she can already cover offers "Use savings" first; monthly options start from $0', async () => {
    const t1 = await plans.draftTurn(MEI, 'Save $3,000 for a trip by June', null, failing());
    expect(t1.options[0]).toMatchObject({ label: 'Use savings', recommended: false, finishDate: today() });
    expect(t1.options[0]?.useSavings?.amount).toBe(3000);
    const monthly = t1.options.slice(1);
    expect(monthly.length).toBeGreaterThanOrEqual(1);
    for (const o of monthly) expect(o.finishDate).not.toBe(today());
    expect(t1.options.filter((o) => o.recommended)).toHaveLength(1);
  });

  it('accepting "Use savings" plans a move (goal not reached yet); marking it done completes the goal', async () => {
    const moves = await import('./moves.ts');
    const t1 = await plans.draftTurn(MEI, 'Save $3,000 for a trip by June', null, failing());
    const use = t1.options[0];
    expect(use?.label).toBe('Use savings');
    const view = await plans.acceptDraft(MEI, t1.draftId, use?.id ?? '', failing());
    expect(view.pct).toBeLessThan(1);
    const planned = moves.movesFor(MEI, 'planned').filter((m) => m.source === 'plan');
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ amount: 3000, fromAccountId: use?.useSavings?.fromAccountId, toAccountId: use?.useSavings?.toAccountId });
    expect(view.strategies.map((s) => s.strategy.id)).toContain(planned[0]?.strategyId);
    moves.markMoveDone(MEI, planned[0]?.id ?? '', { amount: null });
    const after = await plans.goalPlan(MEI, view.goal.id, failing());
    expect(after.pct).toBe(1);
    expect(after.current).toBeGreaterThanOrEqual(3000);
  });
});

describe('accept → goal plan → tracking', () => {
  let goalId = '';

  it('accepting an option creates the active goal and linked strategies in one go', async () => {
    const t1 = await plans.draftTurn(PRIYA, 'Save $3,000 for a trip by June', null, failing());
    expect(t1.options.length).toBeGreaterThanOrEqual(2);
    const balanced = t1.options.find((o) => o.label === 'Balanced') ?? t1.options[0];
    const view = await plans.acceptDraft(PRIYA, t1.draftId, balanced?.id ?? '', failing());
    goalId = view.goal.id;
    expect(view.goal).toMatchObject({ status: 'active', targetAmount: 3000, label: expect.any(String) });
    expect(view.strategies.length).toBe(balanced?.components.length);
    for (const s of view.strategies) expect(s.strategy.goalId).toBe(goalId);
    expect(view.checkIns).toEqual([]);
    expect(view.review).toBeNull();
    // Priya spends a little more than she earns → a two-phase plan that starts in Step 1.
    expect(balanced?.phaseOne?.shortfall).toBeGreaterThan(0);
    expect(view.phase).toBe('free_up');
    expect(view.phaseOne).toMatchObject({ closed: false });
    expect(view.phaseOne?.shortfallAtStart).toBeCloseTo(balanced?.phaseOne?.shortfall ?? -1, 2);
    expect(view.prediction.basis[0]?.label).toMatch(/^Step 1/);
    expect(view.prediction.basis.map((r) => r.label)).toContain('Pace used');
    expect(view.series.planned.length).toBeGreaterThan(1);
    const active = count("SELECT COUNT(*) AS c FROM goals WHERE user_id = ? AND status = 'active'", PRIYA);
    expect(active).toBe(1);
    const list = plans.listGoals(PRIYA);
    expect(list[0]?.goal.id).toBe(goalId);
  });

  it('check-ins: one per full month since the start, idempotent, at most one AI note per request', async () => {
    // Pretend the plan started 3 full months ago.
    const start = addMonths(`${today().slice(0, 7)}-01`, -3);
    sqlite.prepare('UPDATE goals SET created_at = ? WHERE id = ?').run(`${start}T12:00:00.000Z`, goalId);
    sqlite.prepare('UPDATE strategies SET start_date = ? WHERE goal_id = ?').run(start, goalId);
    const { provider, tasks } = noteProvider();
    const view = await plans.goalPlan(PRIYA, goalId, provider);
    expect(view.checkIns.map((c) => c.month)).toEqual([2, 1, 0].map((i) => addMonths(start, i).slice(0, 7)));
    expect(tasks.filter((t) => t === 'plan_checkin')).toHaveLength(1);
    expect(view.checkIns[0]?.note?.source).toBe('ai');
    expect(view.checkIns[1]?.note?.source).toBe('fallback');
    for (const c of view.checkIns) if (c.note?.source === 'fallback') expect(c.note.text).not.toContain(c.why.because);
    expect(view.prediction.basis[0]?.label).not.toBe('Pace used');

    const again = await plans.goalPlan(PRIYA, goalId, provider);
    expect(again.checkIns).toEqual(view.checkIns);
    expect(tasks.filter((t) => t === 'plan_checkin')).toHaveLength(1);
    expect(count('SELECT COUNT(*) AS c FROM plan_checkins WHERE goal_id = ?', goalId)).toBe(3);
  });

  it('extend pushes the date; close marks the goal done, completes strategies and writes a review once', async () => {
    const before = await plans.goalPlan(PRIYA, goalId, failing());
    const extended = await plans.closeGoal(PRIYA, goalId, { action: 'extend', months: 2 }, failing());
    expect(extended.goal.targetDate).toBe(addMonths(before.goal.targetDate ?? '', 2));
    const closed = await plans.closeGoal(PRIYA, goalId, { action: 'close' }, failing());
    expect(closed.goal.status).toBe('done');
    expect(closed.strategies.every((s) => s.strategy.status === 'completed')).toBe(true);
    expect(closed.review?.outcome).toMatch(/stopped|reached/);
    expect(count('SELECT COUNT(*) AS c FROM plan_reviews WHERE goal_id = ?', goalId)).toBe(1);
    // The deterministic note is its own sentence (outcome + biggest share + next step), not why.because again.
    expect(closed.review?.note?.source).toBe('fallback');
    expect(closed.review?.note?.text).not.toContain(closed.review?.why.because ?? '∅');
    expect(closed.review?.note?.text).toMatch(/Next:/);
    await expect(plans.closeGoal(PRIYA, goalId, { action: 'close' }, failing())).rejects.toMatchObject({ status: 409 });
    const restarted = await plans.closeGoal(PRIYA, goalId, { action: 'restart' }, failing());
    expect(restarted.goal.status).toBe('active');
    expect(restarted.strategies.every((s) => s.strategy.startDate === today() && s.strategy.status === 'active')).toBe(true);
    expect(restarted.review).toBeNull();
  });

  it('unknown goal is a 404', async () => {
    await expect(plans.goalPlan(JORDAN, goalId, failing())).rejects.toMatchObject({ status: 404 });
  });
});

describe('plans that bend, not break (Marcus: a $640 dental bill 8 days ago, from the seed)', () => {
  const MARCUS = 'demo-first-home';
  let goalId = '';
  const addSurprise = (id: string, amount: number, category: string, merchant: string): void => {
    sqlite.prepare(`INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, source, created_at)
      VALUES (?, ?, ?, ?, 'out', ?, ?, 'manual', ?)`).run(id, MARCUS, today(), amount, merchant, category, new Date().toISOString());
  };

  it('accepting a plan reserves a surprise buffer; the seeded surprise opens a bend', async () => {
    const t1 = await plans.draftTurn(MARCUS, 'Save $40,000 for a down payment in 4 years', null, failing());
    const rec = t1.options.find((o) => o.recommended);
    const buffer = rec?.surpriseBuffer;
    expect(buffer?.monthly).toBeGreaterThan(0);
    expect(buffer?.monthly).toBeLessThanOrEqual((rec?.monthlyTotal ?? 0) * 0.4);
    const view = await plans.acceptDraft(MARCUS, t1.draftId, rec?.id ?? '', failing());
    goalId = view.goal.id;
    expect(sqlite.prepare('SELECT plan_monthly AS p, buffer_monthly AS b FROM goals WHERE id = ?').get(goalId))
      .toEqual({ p: (rec?.monthlyTotal ?? 0) - (buffer?.monthly ?? 0), b: buffer?.monthly });
    expect(view.buffer).toMatchObject({ monthly: buffer?.monthly, balance: 0 });
    expect(view.surprises[0]).toMatchObject({ label: 'Kits Dental Clinic', category: 'health', amount: 640, coveredByBuffer: 0 });
    expect(view.bend?.surprise.amount).toBe(640);
    expect(view.bend?.impact.shortfall).toBe(640);
    expect(view.bend?.options.length).toBeGreaterThanOrEqual(2);
    expect(view.bend?.options.filter((o) => o.recommended)).toHaveLength(1);
  });

  it('replan: 404 for an unknown option or another user; push_date moves the goal + strategy dates; handled once', async () => {
    const before = await plans.goalPlan(MARCUS, goalId, failing());
    const push = before.bend?.options.find((o) => o.kind === 'push_date');
    const days = before.bend?.impact.daysLate ?? 0;
    expect(push).toBeDefined();
    await expect(plans.replanGoal(MARCUS, goalId, { optionId: 'nope' }, failing())).rejects.toMatchObject({ status: 404 });
    await expect(plans.replanGoal(PRIYA, goalId, { optionId: push?.id ?? '' }, failing())).rejects.toMatchObject({ status: 404 });
    const after = await plans.replanGoal(MARCUS, goalId, { optionId: push?.id ?? '' }, failing());
    expect(after.bend).toBeNull();
    expect(after.goal.targetDate).toBe(addDays(before.goal.targetDate ?? '', days));
    expect(after.goal.targetDate).toBe(push?.newTargetDate);
    for (const s of after.strategies) {
      const old = before.strategies.find((b) => b.strategy.id === s.strategy.id);
      expect(s.strategy.endDate).toBe(addDays(old?.strategy.endDate ?? '', days));
    }
    expect(after.surprises[0]).toMatchObject({ label: 'Kits Dental Clinic', coveredByBuffer: 0, uncovered: 640 });
    expect(count('SELECT COUNT(*) AS c FROM plan_bends WHERE goal_id = ?', goalId)).toBe(1);
    expect(count("SELECT COUNT(*) AS c FROM events WHERE type = 'plan_bent' AND user_id = ?", MARCUS)).toBe(1);
    // The same surprise never prompts again; replanning now is a 409.
    await expect(plans.replanGoal(MARCUS, goalId, { optionId: push?.id ?? '' }, failing())).rejects.toMatchObject({ status: 409 });
    expect(count('SELECT COUNT(*) AS c FROM plan_bends WHERE goal_id = ?', goalId)).toBe(1);
  });

  it('raise_monthly raises the plan pace and the transfer; lower_target lowers the goal (one surprise each)', async () => {
    addSurprise('marcus-vet', 450, 'pets', 'Kits Animal Hospital');
    const v1 = await plans.goalPlan(MARCUS, goalId, failing());
    expect(v1.bend?.surprise).toMatchObject({ transactionId: 'marcus-vet', amount: 450, label: 'Kits Animal Hospital' });
    const raise = v1.bend?.options.find((o) => o.kind === 'raise_monthly');
    expect(raise?.newMonthly).not.toBeNull();
    const before = sqlite.prepare('SELECT plan_monthly AS p FROM goals WHERE id = ?').get(goalId) as { p: number };
    const main = v1.strategies.find((s) => s.strategy.template === 'fhsa_contribution' || s.strategy.template === 'auto_transfer_payday');
    const v2 = await plans.replanGoal(MARCUS, goalId, { optionId: raise?.id ?? '' }, failing());
    const extra = (raise?.newMonthly ?? 0) - before.p;
    expect(extra).toBeGreaterThan(0);
    expect(sqlite.prepare('SELECT plan_monthly AS p FROM goals WHERE id = ?').get(goalId)).toEqual({ p: raise?.newMonthly });
    const raised = v2.strategies.find((s) => s.strategy.id === main?.strategy.id)?.strategy;
    expect(raised?.monthlyAmount).toBeCloseTo((main?.strategy.monthlyAmount ?? 0) + extra, 2);
    expect(raised?.title).toContain(`$${(main?.strategy.monthlyAmount ?? 0) + extra}`);
    expect(v2.bend).toBeNull();

    addSurprise('marcus-car', 500, 'car_maintenance', 'Kal Tire');
    const v3 = await plans.goalPlan(MARCUS, goalId, failing());
    const lower = v3.bend?.options.find((o) => o.kind === 'lower_target');
    expect(lower).toBeDefined();
    const v4 = await plans.replanGoal(MARCUS, goalId, { optionId: lower?.id ?? '' }, failing());
    expect(v4.goal.targetAmount).toBe(40000 - Math.ceil((v3.bend?.impact.shortfall ?? 0) / 10) * 10);
    expect(count("SELECT COUNT(*) AS c FROM events WHERE type = 'plan_bent' AND user_id = ?", MARCUS)).toBe(3);
  });
});

describe('goal horizon follows the date (Marcus: $40k down payment in 4 years)', () => {
  const MARCUS = 'demo-first-home';

  it('a 4-year goal reachable at Balanced (past 36 months) meets its date and is not "behind" right after accept', async () => {
    // $12,000 at Balanced's goal portion (~$280/mo after the surprise buffer) takes ~43 months.
    const t1 = await plans.draftTurn(MARCUS, 'Save $12,000 for a down payment in 4 years', null, failing());
    const targetDate = t1.goal?.targetDate ?? '';
    expect(targetDate >= addMonths(today(), 47)).toBe(true);
    const balanced = t1.options.find((o) => o.label === 'Balanced');
    expect(balanced?.finishDate).not.toBeNull();
    expect((balanced?.finishDate ?? '9999') > addMonths(today(), 36)).toBe(true);
    expect((balanced?.finishDate ?? '9999') <= targetDate).toBe(true);
    expect(balanced?.meetsTargetDate).toBe(true);
    expect(t1.reply.text).not.toMatch(/3 years/);
    const view = await plans.acceptDraft(MARCUS, t1.draftId, balanced?.id ?? '', failing());
    expect(['on_track', 'not_started']).toContain(view.status);
    expect(view.prediction.likelyDate).not.toBeNull();
    expect((view.prediction.likelyDate ?? '9999') <= targetDate).toBe(true);
  });

  it('$40,000 in 4 years is out of reach even within 60 months: the reply says so against the date', async () => {
    const t1 = await plans.draftTurn(MARCUS, 'Save $40,000 for a down payment in 4 years', null, failing());
    expect(t1.options.every((o) => o.finishDate === null && o.meetsTargetDate === false)).toBe(true);
    expect(t1.reality?.meetsDate).toBe(false);
    expect(t1.reply.text).toMatch(/\$40,000 by \w{3} \d{4} needs \$[\d,]+ a month/);
    expect(t1.reply.text).not.toMatch(/3 years/);
  });
});
