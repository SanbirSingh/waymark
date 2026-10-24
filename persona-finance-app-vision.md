# Persona-Driven AI Finance App — Vision & Notes

*Name decided (Oct 23, 2026): **Waymark** (app) · **Scout** (the AI). Earlier ideas: Cohort, Wayfund, Tailr, Peerwise*
*Status: early concept / personal side project · Last updated: October 23, 2026*

---

## 1. Core Idea

A personal finance app that adapts to people instead of making them learn how to navigate it. It works in two complementary modes:

- **Intent box** → reactive. Users state goals in plain language ("save $3,000 in six months") and the app builds an experience around that goal.
- **Persona engine** → proactive. The app understands who the user is, compares them to people like them, and suggests what matters for them right now.

---

## 2. The Vision

An app where the AI does the work:

1. **AI-built dashboard.** Widgets chosen for you based on your life stage, goals, and accounts. It works as a quick summary of what matters.
2. **Effortless input.** Speak to add expenses, snap a photo to add bills, and transactions log automatically.
3. **Personalized recommendations** based on age group, goals, income, balances, and debts.
4. **Peer comparison.** "How people like you are doing" (same age group and income band).
5. **Yes / No / Later suggestions** that turn into tracked **strategies**.
6. **Strategy board** that tracks outcomes and explains why each strategy worked or didn't.

---

## 3. How It Works

```
Your data (chequing, savings, loans, income, age, goals)
        ↓
Persona engine (life stage + behaviour, not age alone)
        ↓                         ↓
Peer benchmark            Intent box (plain language)
        ↓                         ↓
   Recommendation engine (ranked + risk-tagged)
        ↓
Adaptive home screen (widgets per persona)
        ↓
User acts (Yes / No / Later) → strategy tracked → results feed back into persona
```

### Four technical layers
| Layer | What it does |
|---|---|
| **Data in** | Bank aggregator (e.g. Flinks) now; official Canadian open banking later |
| **Features** | Savings-to-income ratio, emergency cushion months, debt-to-income, rent detected, unused TFSA/FHSA room, life stage |
| **Decision engine** | Explainable if/then rules first, ML ranking later |
| **AI layer** | LLM explains suggestions in plain language and composes the dashboard. It does **not** decide the numbers. |

### Example recommendation rules
- Emergency cushion over 6 months + no high-interest debt → suggest investing
- Rent detected + stable income + age 25–40 → FHSA and first-home content
- Car loan → refinancing or payoff tips (**not** mortgage; a car loan doesn't signal mortgage readiness)
- Mortgage readiness signals → rent payments, steady income, down-payment savings

### Example widgets (risk-tagged)
MVP: Savings goal · Emergency fund · Spending insight · TFSA / FHSA (education) · Peer comparison
Later: Mortgage readiness · Investing (high risk)
Out of scope: credit widgets (dropped for feasibility)

---

## 4. Personas

- Based on **life stage + behaviour**, not age alone (income band, debts, renting vs. owning, dependents, spending patterns).
- Examples: young renter building credit → TFSA/FHSA + credit widgets; mid-career → mortgage renewal + RRSP; near retirement → drawdown + estate planning.
- Peer benchmarks can start from **Statistics Canada** data by age group (savings, debt, net worth), before there are enough users to benchmark against each other.
- Benchmark framing: percentile ranges, positive tone ("ahead on savings, behind on emergency fund"), and opt-out available.

---

## 5. Automating Data Entry

Goal: manual entry should be the rare exception.

1. **Bank feed (backbone).** The aggregator covers most card and chequing spending.
2. **iPhone Wallet taps.** The Shortcuts "Transaction" automation (iOS 17+) fires when a card is tapped in Wallet and passes merchant, amount, and card to the app. Users set it up once via an "add shortcut" link. Field availability varies by card and bank, so test with Canadian banks.
3. **Apple FinanceKit.** Currently US and UK only. Build for it so Canada is ready if Apple expands it.
4. **Android notification listener.** With permission, reads Google Wallet and bank purchase alerts.
5. **Email receipts** (Gmail/Outlook) for item-level detail.
6. **Receipt photos.** AI reads merchant, total, and items; mainly for cash.
7. **Voice/chat entry.** "Spent 40 cash on a haircut."

**AI cleanup:** merchant name cleaning ("SQ *TIMS 4432" → Tim Hortons), learning from corrections, recurring bill and payday detection, duplicate matching.

**Instant + confirmed:** log the tap instantly for real-time budgets, then match it with the bank transaction 1–2 days later as the source of truth.

**One-tap confirmations** instead of forms, e.g. "Was this $120 Costco trip groceries or household? Split it?"

---

## 6. Suggestions → Strategies

### Suggestion card design
- Options: **Yes / No / Later** (Later avoids learning wrong "no"s caused by bad timing)
- After **No**, one-tap reason chips: "Not relevant", "Can't afford it now", "Already did it"
- Show the **reason** under each suggestion ("You have $4,200 in chequing earning nothing…")
- **Yes actually acts:** moves money, sets a reminder, or opens an application, with confirmation for anything involving money
- **1–3 suggestions per day** maximum

### Friction rules
- **More money or risk → more pause.** Money moves get an impact preview. High-risk suggestions (investing, credit, bigger loans) get a checkpoint or a 24-hour "sleep on it" option. Goals: user sets their own amount and date to build ownership.
- **Small actions → one tap.**
- **No and Later always stay one tap.** Making "no" harder is a dark pattern.

### Strategy board
1. **Pick** a strategy and adjust the amount and timeline
2. **Plan:** the AI breaks it into steps
3. **Track:** progress bar + checkpoints + on-track / behind status
4. **Explain:** why it worked or slipped, based on **actual transaction data**, never AI guesses
5. **Adjust or close:** extend, change amounts, or finish with a summary

Board sections: Active · Completed (with results) · Paused/abandoned (with reason)

Peer layer: "People your age who tried this succeeded 68% of the time. The ones who succeeded automated their transfers."

---

## 7. Strategy Pulse (Peer Strategies, Not Portfolios)

**Inspiration:** Wealthsimple's *Portfolio Pulse* ("Investors like me") shows anonymous clients' holdings and returns so users can compare portfolios. It's opt-in, uses random usernames, and offers birth-year comparisons.

**Our twist:** compare **what people did** (strategies and habits), not **what they own** (stocks and returns).

| | Wealthsimple Portfolio Pulse | Our Strategy Pulse |
|---|---|---|
| Compares | Holdings and returns | Strategies, habits, and outcomes |
| Who it helps | Investors | Everyone, including people not investing yet |
| What drives results | Often market luck, short-term | Repeatable behaviour |
| Action | Copy a portfolio (edges toward investment advice) | Copy a habit (safer, more useful) |

### Example card
> **QuietOtter27** · same age band, similar income
> **Strategy:** $150 auto-transfer every payday + $200/month food delivery cap
> **Result:** built a 3-month emergency fund in 7 months
> 68% of people who tried this finished it
> **[Try this strategy]** → adds it to your strategy board

### How it connects
- **"Try this strategy"** sends the strategy straight to the user's **strategy board** (Section 6).
- Every completed or abandoned strategy feeds the **outcome data** behind success rates, the core of the moat.
- Strategy results are checked against the **rules library** (Section 8) so popular-but-risky habits aren't promoted.

### Borrowed from Wealthsimple
- Random usernames, never linked to profiles
- Opt-in participation with instant opt-out
- Filter by age band or birth year, and by income band
- Time-range tabs showing strategy progress over time instead of returns

### Guardrails
- **Avoid upward-comparison backfire:** show strategies from people **one step ahead**, not only top performers.
- **Show success rates, not just winners:** "68% finished" is more honest than a single success story.
- **Privacy:** minimum group sizes before showing any stat; no exact balances that could identify someone.
- **Cold start:** until there are enough users, use StatCan benchmarks and clearly labelled example strategies.
- **Competitive risk:** Wealthsimple could extend this to everyday money. Our edge is depth on strategies and outcomes.

---

## 8. Affordability Engine ("Can I afford it?") & Rules Library

Recommendations come from established financial rules first. The AI only explains them. Every answer has visible reasoning, but **sources are kept internal and are not cited to the user**, so answers stay short and conversational.

### How it works
1. **Rules library (internal source of truth).** Each rule is stored with its source, date, and review schedule. The team uses these for accuracy; users never see the citations.
2. **Calculation engine.** Code runs the user's numbers against the rules. The AI never invents figures.
3. **AI explanation.** A plain-language answer with the reasoning in everyday terms and no source names. For example, say "a safe cushion is 3–6 months of essentials" rather than "according to FCAC…".

### Verdicts
- **Comfortable.** Fits the plan with no impact on goals or safety net.
- **Stretch.** Doable, but it slows a goal or thins the cushion.
- **Would hurt.** Breaks the safety net or a key guideline.

Every verdict includes **the reason** and **at least one path to yes**, such as saving for X months or choosing a cheaper option.

### Example: "I want to buy a $1,600 iPhone"
User has $2,500 in savings and $2,000/month in essentials.
- Rule: emergency cushion of 3–6 months of essentials ($6,000–$12,000)
- Math: paying cash leaves $900, under half a month of essentials
- Shown to user: *"This would hurt. You're already below a safe cushion, and this would leave you with less than two weeks of essentials. Saving $270/month gets you there in 6 months without touching your safety net, or a $900 model keeps $1,600 in savings."*

### Starter rules library (internal)
| Rule | Used for | Internal source | Phase |
|---|---|---|---|
| Emergency fund: 3–6 months of essentials | Purchase checks, savings goals | FCAC guidance | MVP |
| Starter buffer: ~$1,000 before bigger goals | Early-stage users | Common planning guidance | MVP |
| Purchase impact: keep cushion above target after buying | "Can I afford it?" | Derived from emergency fund rule | MVP |
| Spending split, e.g. 50/30/20 (needs/wants/savings) | Spending insights | Common rule of thumb | MVP |
| Pay off high-interest debt before investing | Investing suggestions | Common planning principle | Later |
| Car: 20% down, loan ≤ 4 years, car costs < 10% of income | Car purchase checks | Common rule of thumb (20/4/10) | Later |
| Housing: GDS ≤ 39%, TDS ≤ 44%, stress-tested rate | Mortgage readiness | CMHC / OSFI | Later |
| TFSA / FHSA contribution room and rules | Account education | CRA (changes yearly) | MVP (education) |

### Design rules
- **No citations in the UI.** Reasoning is shown in plain words; source names stay in the internal library.
- **Honest, not preachy.** The user decides; the app makes the tradeoff clear.
- **No rule, no authority.** If no rule applies, the AI says it's giving a general view rather than sounding official.
- **Version every rule.** Limits and rates change; store the date and review on a schedule (CRA limits yearly).
- **Stay educational.** Phrase as "based on common guidelines," not "you can't afford this," to stay clear of regulated advice.
- **Later, add outcome data:** "People in your situation who bought this kept their savings plan 70% of the time."

---

## 9. Customer Discovery (Reddit & review research, 2026)

| Pain point | Opportunity |
|---|---|
| Tracking shows what you spent, not how to change it | Recommendations + strategies that act |
| People stop logging and lose the habit | Automation + proactive widgets |
| Bank sync breaks, categories are wrong (top 1-star complaint) | Reliable Canadian sync + AI cleanup |
| Distrust of bank linking | Clear consent, opt-in sources, limited no-link mode |
| Subscription fatigue, paywalled sync, app shutdowns (Mint) | Fair pricing, easy data export |

Real example (r/SavingMoney, early 2026): someone earning $68k tracked every expense for four months and was still broke. A commenter's takeaway: tracking tells you what you spend on, not how to stop spending.

**Biggest risk:** this app needs more data than most, and data sharing is exactly what many people refuse.

---

## 10. The Moat

**Features are not a moat.** AI, widgets, personas, UI, and "intent-driven" can all be copied.

**My vision is the wedge** (why people try and stay):
- AI-built dashboard, effortless input, call-to-action suggestions, peer insights

**What it can turn into a moat:**
1. **Outcome data (strongest).** Every Yes/No/Later and every strategy result teaches what advice works for which person. That compounds and can't be copied.
2. **Action layer.** Actually moving money and opening accounts needs integrations, consent flows, and licensing, which are hard to copy.
3. **Personalized dashboard** that learns over time, so switching apps means starting from zero.
4. **B2B distribution:** credit unions and smaller fintechs that can't build this themselves.
5. **Canadian depth:** TFSA/FHSA/RRSP rules, Canadian bank sync, French-language support.
6. **Trust and compliance:** licensing and open banking accreditation.

**Pitch line:** *"We win users with an app that does the work for you, and we stay ahead because every action teaches us what actually improves people's finances."*

**Key metrics from day one:** advice acted on · strategies completed · finances measurably improved

---

## 11. Regulatory & Data Notes (Canada)

- Canada's consumer-driven banking (open banking) framework was not yet live as of October 2026. Budget 2025 targeted Q3 2026; launch may slip to late 2026 or early 2027.
- Use aggregators (e.g. Flinks) until then.
- **Education is low risk** ("people in your situation often consider an FHSA"). **Specific product advice** ("buy this fund", "you qualify for this mortgage") can be regulated advice. Hand off to licensed partners.
- Avoid age-based targeting of credit offers that could raise fairness concerns.
- **Get a fintech lawyer review before launch.**

---

## 12. MVP Scope (decided)

**In the MVP**
- **Manual entry only, made as fast as possible:** voice ("spent 40 on a haircut"), receipt photo, quick-add buttons for frequent expenses. Target: under 5 seconds per entry.
- **Self-reported balances:** user enters chequing, savings, and loan balances at onboarding, with a monthly "update your balances" prompt.
- **One spending stream (decided Oct 23, 2026):** expenses and income are tracked as a single stream, not per account. Accounts hold balances; only loan payments and savings transfers link to an account. Per-account tracking ("paid with Visa") waits for bank sync, where it comes automatically — asking "which account?" on every manual entry would break the 5-second goal.
- **Goal plans with Scout:** set a goal in plain language, Scout offers 2–3 engine-built plans sized from real left-over money and spending trends, then tracks progress, predicts the finish date from actual habits, checks in monthly, and reviews the result at the end.
- **AI-built dashboard:** summary + 4–5 widgets chosen per life stage.
- **Life-stage suggestions** with Yes / No / Later.
- **Strategy board** with progress tracking and "why it worked / slipped" explanations.
- **Strategy Pulse:** anonymous peer strategies with success rates and "Try this strategy" (see Section 7). Starts with labelled example strategies until there are enough users.
- **Intent box:** goals in plain language.
- **"Can I afford it?" check:** rule-based verdicts (Comfortable / Stretch / Would hurt) with plain-language reasoning; sources kept internal.

**Later (not MVP)**
- Bank feed via aggregator (Flinks), then official open banking
- iPhone Wallet taps (Shortcuts), Android notification capture, email receipts
- Mortgage readiness and investing suggestions
- B2B offering for credit unions

**Dropped**
- Credit widgets (not feasible for MVP)

---

## 13. Feature Justification (Evidence)

Each MVP feature mapped to the user pain it solves and the evidence behind it.

### Fast manual entry (voice, photo, quick-add)
- **Pain:** time. In Debt.com's 2026 budgeting survey, "it's too time-consuming" became the #1 reason people don't budget for the first time (34% of non-budgeters, up from 16% in 2025).
- **Pain:** the habit dies. Bankrate (March 2025): only 29% of Americans reviewed their budget in a 30-day period, and 34% tracked spending.
- **Why manual is acceptable for the MVP:** "pain of paying" (behavioural economics) suggests logging a purchase yourself increases awareness compared with transactions appearing silently. App reviews also show bank sync is the #1 source of 1-star complaints (~21%), so manual-first avoids the biggest failure point and the trust barrier of bank linking.
- **Design rule:** manual must feel near-effortless, or we recreate the #1 reason people quit.

### AI-built dashboard + suggestions that act
- **Pain:** tracking without direction. A widely shared r/SavingMoney post (early 2026): someone tracked every expense for four months and was still broke; commenters noted tracking shows what you spent, not how to change it.
- **Pain:** no trusted guidance. Co-operators (June 2025): 43% of Canadians don't know who to trust for financial advice; only 1 in 3 works with an advisor. Those with an advisor were twice as likely to say they're on track for their goals (52% vs. 26%).
- **Pain:** young people lack access. FCAC's 2024 Canadian Financial Capability Survey: Canadians aged 18–34 were the least likely to consult a professional advisor (20%) and most likely to rely on friends or family (57%).
- **Positioning:** the app is the "money manager" most people can't afford or don't have.

### Life-stage personalization
- **Pain:** generic advice doesn't fit. Ipsos poll for Simplii/CIBC (July 2025): 91% of Canadians agree financial advice should be personalized by generation and life stage; 34% of Gen Z say advice from older generations isn't relevant to them.
- **Pain:** overwhelm. Same poll: about 40% of women and 35–54-year-olds feel overwhelmed by the number of financial tools available.

### Strategy board (flexible plans, explain why)
- **Pain:** rigid budgets lead to guilt and quitting. Discover's 2025 survey: only 22% set a budget and stuck to it; experts point to rigid rules and shame after slip-ups.
- **Pain:** "makes me anxious/bad" was the #2-ranked reason for not budgeting in Debt.com's 2026 survey (13%).
- **Design rule:** when a strategy slips, explain it neutrally from real data and offer to adjust, never scold.

### Peer comparison (with guardrails)
- **Caution:** Beshears et al. (*Journal of Finance*, 2015) found that showing low savers their peers' high savings rates **decreased** savings for some groups; discouragement from upward comparison drove it.
- **Design rules:**
  - Compare to an achievable next step ("people one step ahead of you"), not top performers
  - Lead with where the user is doing well
  - Make it opt-in, and test it before relying on it

### Evidence caveats
- Several "Reddit summary" and statistics articles are published by budgeting-app companies; treat as directional.
- Most survey data is US-based; Canadian sources (Co-operators, FCAC, Ipsos/Simplii) are used where available.
- Validate with our own interviews before building.

---

## 14. Build Plan

**Phase 1 — MVP**
- Synthetic profiles for demo, then real manual-entry users
- 3–4 life-stage personas, 15–20 recommendation rules
- Fast manual entry, AI dashboard, Yes/No/Later, strategy board, guarded peer comparison
- Track acted-on, strategy completion, and improvement from day one

**Phase 2 — Pilot**
- 8–10 discovery interviews, then a small pilot
- Aggregator bank feed + AI categorization

**Phase 3 — Scale**
- Wallet taps, notification capture, email receipts
- Outcome-driven ML ranking
- Official open banking + B2B credit union offering

---

## 15. Open Questions

- [ ] Consumer brand or engine behind other apps (B2B)? These lead to different companies.
- [ ] Hackathon pitch, team build, or standalone project?
- [ ] Final name (check domain, app stores, and Canadian trademark)
- [ ] Licensing path for actions that move money
- [ ] Pricing model that avoids subscription fatigue

## 16. Next Steps

- [ ] Draft the first 20 recommendation rules (signal → persona → suggestion → risk tag)
- [ ] Phone mockups: AI dashboard for two different users + strategy board
- [ ] Customer interview script
- [ ] Browse r/PersonalFinanceCanada, r/budget, r/ynab (past year) for more pain points
