// Account rules: idle cash, TFSA / FHSA / RRSP education, investing education, pre-retirement.

import type { SuggestionDraft } from '../../../shared/types.ts';
import type { Rule, RuleContext } from '../types.ts';
import * as W from '../why.ts';
import { balanceOf, hasHomeIntent, monthlySurplus, STARTER_BUFFER } from '../features.ts';
import { formatCad, formatMonths, formatPct, roundDownTo } from '../format.ts';
import { isStableIncome } from '../lifeStage.ts';
import {
  estimateTfsaRoom, FHSA_ANNUAL_LIMIT, FHSA_LIFETIME_LIMIT, LIMITS_YEAR, RRSP_CONVERSION_AGE, RRSP_DOLLAR_LIMIT,
  TFSA_ANNUAL_LIMIT,
} from '../limits.ts';
import { draft, learn, meta, NEXT_REVIEW_CRA, sizeMonthly } from './helpers.ts';

const IDLE_TRIGGER = 500;
/** Take-home above ~$5,000/month is roughly where RRSP deductions start to matter more. */
const RRSP_INCOME_TRIGGER = 5000;

const idleMeta = meta(
  'idle_chequing', 'Move idle chequing to savings / TFSA', 'Users with cash above one month of essentials in chequing',
  'Common planning guidance (keep about one month of expenses in chequing)',
);

function idleChequing(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (f.idleChequing < IDLE_TRIGGER) return null;
  const { accounts, economy } = ctx.input;
  const amount = roundDownTo(f.idleChequing, 50);
  const chequing = balanceOf(accounts, 'chequing');
  const dest = f.highInterestDebt > 0 ? 'your credit card or a savings account' : 'a savings account or TFSA';
  const rate = economy?.policyRate ?? null;
  const why = rate !== null ? `With the Bank of Canada rate at ${formatPct(rate, 2)}, moving it to ${dest}` : `Moving it to ${dest}`;
  return draft(idleMeta, {
    title: `Move ${formatCad(amount)} out of chequing`,
    why: W.why(
      [W.row('Chequing', W.cad(chequing)), W.row('Essentials', W.perMo(f.monthlyEssentials)), W.row('Idle cash', W.cad(amount), 'caution'),
        ...(rate !== null ? [W.row('Bank of Canada rate', W.pct(rate, 2))] : [])],
      [W.row('Move', W.cad(amount), 'positive'), W.row('Keeps in chequing', W.cad(chequing - amount))],
      f.highInterestDebt > 0 ? 'It can pay down the card, which costs more than savings earn.' : 'Chequing pays close to nothing; savings and TFSAs pay interest.',
    ),
    reason: `You have ${formatCad(chequing)} in chequing, about ${formatCad(amount)} more than a month of essentials. ` +
      `${why} puts it to work while chequing pays close to nothing.`,
    riskTag: 'low',
    priority: 60,
    action: { kind: 'create_strategy', template: 'move_idle_cash', monthlyAmount: amount, months: 1, targetAmount: amount },
    facts: { chequingBalance: chequing, idleChequing: f.idleChequing, amount, monthlyEssentials: f.monthlyEssentials, policyRate: rate ?? 'n/a' },
  });
}

// ---------------------------------------------------------------------------

const investMeta = meta(
  'investing_education', 'Investing basics once the cushion is full', 'Investing suggestions (education only)',
  'Common planning principle (emergency fund and high-interest debt before investing)',
);

function investing(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (f.cushionMonths <= f.emergencyTargetMonths || f.highInterestDebt > 0) return null;
  return draft(investMeta, {
    title: 'Learn the basics of investing',
    why: W.why(
      [W.cushionMonthsRow(f), W.targetMonthsRow(f), W.row('High-interest debt', 'None', 'positive')],
      [W.row('Next step', 'Learn investing')],
      'Investments can go down as well as up, so learn the basics first.',
    ),
    reason: `Your savings cover ${formatMonths(f.cushionMonths)} of essentials, above your ${f.emergencyTargetMonths}-month target, with no high-interest debt. ` +
      `That's when many people start learning about investing; investments can go down as well as up.`,
    riskTag: 'high',
    priority: 50,
    action: learn('investing_basics'),
    facts: { cushionMonths: f.cushionMonths, targetMonths: f.emergencyTargetMonths, highInterestDebt: f.highInterestDebt },
  });
}

// ---------------------------------------------------------------------------

const fhsaMeta = meta(
  'fhsa_first_home', 'FHSA for renters saving for a first home', 'Account education, first-home content',
  'CRA (FHSA rules: $8,000/yr, $40,000 lifetime)', NEXT_REVIEW_CRA,
);

function fhsa(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const { profile, accounts, goals } = ctx.input;
  // Renting + steady income + age 25–40; car loans and other debts play no part. Never while high-interest
  // debt exists or spending exceeds income: those come first.
  const renting = profile.housing === 'rent' || f.rentDetected;
  if (!renting || f.hasMortgage || profile.age < 25 || profile.age > 40) return null;
  if (!isStableIncome(profile, f.incomeVolatility) || accounts.some((a) => a.type === 'fhsa')) return null;
  if (f.highInterestDebt > 0 || monthlySurplus(f) < 0) return null;
  const homeIntent = hasHomeIntent(profile, goals, accounts);
  const intro = `An FHSA lets you put up to ${formatCad(FHSA_ANNUAL_LIMIT.amount)} a year (${formatCad(FHSA_LIFETIME_LIMIT.amount)} total) toward a first home, tax-deductible going in and tax-free coming out.`;
  const facts = { age: profile.age, homeIntent, fhsaAnnualLimit: FHSA_ANNUAL_LIMIT.amount, fhsaLifetimeLimit: FHSA_LIFETIME_LIMIT.amount, limitsYear: LIMITS_YEAR };
  const monthly = homeIntent && f.cushionBalance >= STARTER_BUFFER ? sizeMonthly(f, FHSA_ANNUAL_LIMIT.amount / 12) : 0;
  if (monthly > 0) {
    return draft(fhsaMeta, {
      title: `Start an FHSA with ${formatCad(monthly)}/month`,
      why: W.why(
        [W.row('Home', 'Renting'), W.row('Income', 'Steady'), W.row('Age', String(profile.age))],
        [W.row('Contribute', W.perMo(monthly)), W.row('In a year', W.signedCad(monthly * 12), 'positive'), W.row('Yearly limit', W.cad(FHSA_ANNUAL_LIMIT.amount))],
        'Contributions are tax-deductible; first-home withdrawals are tax-free.',
      ),
      reason: `${intro} Putting ${formatCad(monthly)} a month in adds ${formatCad(monthly * 12)} over a year.`,
      riskTag: 'low', priority: 55,
      action: { kind: 'create_strategy', template: 'fhsa_contribution', monthlyAmount: monthly, months: 12, targetAmount: monthly * 12 },
      facts: { ...facts, monthlyAmount: monthly, monthlySurplus: monthlySurplus(f) },
    });
  }
  const next = homeIntent ? 'Once your starter buffer is in place, regular contributions can follow.' : 'Worth knowing about if buying a home is ever on your list.';
  return draft(fhsaMeta, {
    title: 'Learn how an FHSA works', reason: `${intro} ${next}`,
    why: W.why(
      [W.row('Home', 'Renting'), W.row('Income', 'Steady'), W.row('Age', String(profile.age))],
      [W.row('Yearly limit', W.cad(FHSA_ANNUAL_LIMIT.amount)), W.row('Lifetime limit', W.cad(FHSA_LIFETIME_LIMIT.amount))],
      homeIntent ? 'Contributions can start once your starter buffer is in place.' : 'Worth knowing if buying a home is ever on your list.',
    ),
    // Without a home goal this is background education, so it ranks below everything practical.
    riskTag: 'low', priority: homeIntent ? 55 : 25, action: learn('fhsa'), facts,
  });
}

// ---------------------------------------------------------------------------

const tfsaMeta = meta(
  'tfsa_room_education', 'TFSA room education', 'Account education', 'CRA (TFSA dollar limits)', NEXT_REVIEW_CRA,
);

function tfsa(ctx: RuleContext): SuggestionDraft | null {
  const { profile, accounts } = ctx.input;
  if (profile.age < 18 || accounts.some((a) => a.type === 'tfsa')) return null;
  const room = estimateTfsaRoom(profile.age);
  return draft(tfsaMeta, {
    title: 'Learn how TFSA room works',
    why: W.why(
      [W.row('TFSA', 'None yet'), W.row('Age', String(profile.age))],
      [W.row(`Room in ${TFSA_ANNUAL_LIMIT.year}`, W.cad(TFSA_ANNUAL_LIMIT.amount)), W.row('Possible room', `up to ${W.cad(room)}`, 'positive')],
      "Growth inside a TFSA isn't taxed, and unused room carries forward.",
    ),
    reason: `TFSA room grows by ${formatCad(TFSA_ANNUAL_LIMIT.amount)} in ${TFSA_ANNUAL_LIMIT.year} and unused room carries forward, so you may have up to about ${formatCad(room)}. ` +
      `Growth inside a TFSA isn't taxed, which makes it a common place for a safety cushion.`,
    riskTag: 'low',
    priority: 30,
    action: learn('tfsa'),
    facts: { tfsaAnnualLimit: TFSA_ANNUAL_LIMIT.amount, estimatedRoom: room, age: profile.age, limitsYear: TFSA_ANNUAL_LIMIT.year },
  });
}

// ---------------------------------------------------------------------------

const rrspMeta = meta(
  'rrsp_education', 'RRSP education for higher incomes', 'Account education', 'CRA (RRSP deduction limit)', NEXT_REVIEW_CRA,
);

function rrsp(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const { profile, accounts } = ctx.input;
  if (profile.age >= 55 || f.highInterestDebt > 0 || accounts.some((a) => a.type === 'rrsp')) return null;
  if (f.monthlyIncome < RRSP_INCOME_TRIGGER && f.lifeStage !== 'established') return null;
  return draft(rrspMeta, {
    title: 'Learn how an RRSP could lower your taxes',
    why: W.why(
      [W.row('Take-home', W.perMo(f.monthlyIncome)), W.row('RRSP', 'None yet')],
      [W.row('Yearly room', '18% of income'), W.row(`${RRSP_DOLLAR_LIMIT.year} maximum`, W.cad(RRSP_DOLLAR_LIMIT.amount))],
      'Contributions are tax-deductible, which helps more at higher incomes.',
    ),
    reason: `RRSP contributions are generally tax-deductible, which helps more at incomes like your ${formatCad(f.monthlyIncome)} a month take-home. ` +
      `Room is 18% of last year's earned income, up to ${formatCad(RRSP_DOLLAR_LIMIT.amount)} for ${RRSP_DOLLAR_LIMIT.year}.`,
    riskTag: 'medium',
    priority: 28,
    action: learn('rrsp'),
    facts: { monthlyIncome: f.monthlyIncome, rrspDollarLimit: RRSP_DOLLAR_LIMIT.amount, limitsYear: RRSP_DOLLAR_LIMIT.year, lifeStage: f.lifeStage },
  });
}

// ---------------------------------------------------------------------------

const drawdownMeta = meta(
  'pre_retirement_drawdown', 'Pre-retirement drawdown education', 'Users 55+', 'CRA (RRSP maturity / RRIF rules)', NEXT_REVIEW_CRA,
);

function drawdown(ctx: RuleContext): SuggestionDraft | null {
  const { profile, accounts } = ctx.input;
  if (profile.age < 55) return null;
  const rrspBal = balanceOf(accounts, 'rrsp');
  const tfsaBal = balanceOf(accounts, 'tfsa');
  const yearsTo71 = Math.max(0, RRSP_CONVERSION_AGE - profile.age);
  const when = yearsTo71 > 0 ? `, ${yearsTo71} ${yearsTo71 === 1 ? 'year' : 'years'} from now` : '';
  const holdings = rrspBal + tfsaBal > 0
    ? `The order of withdrawals from your ${formatCad(rrspBal)} in RRSPs and ${formatCad(tfsaBal)} in a TFSA can change how much tax you pay.`
    : 'The order and timing of withdrawals can change how much tax you pay.';
  return draft(drawdownMeta, {
    title: 'Plan how savings turn into income',
    why: W.why(
      [W.row('Age', String(profile.age)), W.row('RRSPs', W.cad(rrspBal)), W.row('TFSA', W.cad(tfsaBal))],
      [W.row('Convert RRSPs by', `age ${RRSP_CONVERSION_AGE}`), W.row('Years left', String(yearsTo71))],
      'The order of withdrawals can change how much tax you pay.',
    ),
    reason: `RRSPs must become a RRIF or similar by the end of the year you turn ${RRSP_CONVERSION_AGE}${when}. ${holdings}`,
    riskTag: 'low',
    priority: 50,
    action: learn('rrsp'),
    facts: { age: profile.age, rrspBalance: rrspBal, tfsaBalance: tfsaBal, yearsToConversion: yearsTo71 },
  });
}

export const ACCOUNT_RULES: Rule[] = [
  { meta: idleMeta, evaluate: idleChequing },
  { meta: investMeta, evaluate: investing },
  { meta: fhsaMeta, evaluate: fhsa },
  { meta: tfsaMeta, evaluate: tfsa },
  { meta: rrspMeta, evaluate: rrsp },
  { meta: drawdownMeta, evaluate: drawdown },
];
