# Waymark Design System (v3: soft canvas, floating cards, one dark hero)

Mobile-first (390px), calm, plain, honest. Tokens: `web/src/styles/tokens.css`; cheat sheet: `web/src/styles/README.md`. Inspiration: `docs/design-inspiration/` (feel only). Mostly black, white and grey; colour only where it carries meaning.

## 1. Principles
1. **Lead with what is going well.** Good news or the neutral fact first, then the nudge.
2. **Honest, never alarming.** "Would hurt" is a calm one-line verdict in the status colour plus a path forward. No red flood.
3. **One tap to say no.** Yes / No / Later have equal size; only Yes is filled.
4. **Numbers are the hero**: big, tight, tabular, with the unit or decimals dimmed (`0.4 months`, `$960.00`).
5. **Never colour alone.** Every status = icon + label + colour; the app reads in greyscale.
6. **Floating cards on a soft canvas.** Cards group a thing; hairlines only separate rows inside a card.
7. **Very little text.** One line per element; the rest behind "Why?" / "Details" or an (i) toggle.

## 2. Palette
| Token | Light | Dark | Use |
|---|---|---|---|
| `surface` | `#F2F2F4` | `#0A0A0B` | Page canvas |
| `card` | `#FFFFFF` | `#161618` | Floating cards, inputs, sheets |
| `sunken` | `#F3F3F5` | `#202024` | Icon circles, round icon buttons |
| `ink` / `muted` | `#0B0B0C` / `#5F6064` | `#F5F5F7` / `#A0A0A8` | Text |
| `border` / `border-strong` | `#E6E6EA` / `#8A8A90` | `#2A2A2F` / `#74747C` | Row hairlines / control outlines, tracks |
| `brand` / `on-brand` | `#0B0B0C` / `#FFFFFF` | `#F5F5F7` / `#0A0A0B` | Primary pill, active tab, avatar |
| `positive` `caution` `negative` | `#0F7B3F` `#8F5A00` `#C0302B` | `#4CC77A` `#EDB23E` `#FF7A70` | Status text, icon, dot, bar fill only |
| `hero` | `#121214` (gradient to grey highlight) | `#1C1C20` | The dark hero card, same look in both modes |
| `hero-muted` / hero status | `#B4B4BC` / `#4CC77A #EDB23E #FF7A70` | same | Text on the hero |
| `bar-1/2/3` | `#0B0B0C #8A8A90 #D9D9DE` | `#F5F5F7 #74747C #3A3A40` | Data marks |

No accent colour: progress is black (or white in dark); status colours appear only when state matters.

### Contrast (computed, WCAG 2.x; AA text 4.5, UI 3.0)
| Pair | Light (page / card) | Dark (page / card) |
|---|---|---|
| ink | 17.6 / 19.7 | 18.2 / 16.6 |
| muted | 5.6 / 6.3 | 7.6 / 7.0 |
| positive | 4.8 / 5.3 | 9.2 / 8.4 |
| caution | 5.2 / 5.8 | 10.4 / 9.5 |
| negative | 5.1 / 5.7 | 7.8 / 7.1 |
| border-strong (UI) | 3.1 / 3.4 | 4.3 / 3.9 |
| on-brand on brand | 19.7 | 18.2 |

On the hero (lightest point `#2B2B31` / darkest `#0E0E10`): white 14.1 / 19.3, hero-muted 6.8 / 9.4, hero green 6.5 / 9.0, amber 7.4 / 10.1, red 5.5 / 7.6. No text pair is below AA. Hairlines are decorative; inputs and secondary controls carry a `border-strong` or a text label.

## 3. Status semantics (icon + label + colour)
| Domain | State | Icon | Label | Colour |
|---|---|---|---|---|
| Verdict | comfortable / stretch / would_hurt | circle-check / gauge / shield-half | Comfortable / A stretch / Would hurt | positive / caution / negative |
| Track | ahead, on_track / behind / not_started | trending-up, check / clock / none | Ahead, On track / A bit behind / Not started | positive / caution / muted |
| Risk | low / medium / high | none / dot / dot | none / Medium risk / Higher risk | none / caution dot / negative dot (label muted) |

Status is coloured icon + text, never a filled pill. "Behind" is never red; "Would hurt" never shakes or opens a modal.

## 4. Typography
One family: **Plus Jakarta Sans** (400-800), loaded in `web/index.html`; ships `tnum`, so money uses the `money` utility. Hero number `text-6xl font-bold tracking-tighter`; stat/widget number `text-3xl`/`text-4xl font-bold`; screen title `text-3xl font-bold`; card title `text-lg`/`text-xl font-bold`; body `text-base`; labels `text-sm text-muted`; minimum `text-xs`. Money: CAD via Intl en-CA, `BigMoney` dims the cents; true minus; "2.4 months".

## 5. Shape, spacing, motion
- Cards `rounded-3xl` (28px), `p-5`, soft diffuse `shadow-soft` (no hard borders; dark mode uses a faint 1px ring). Gap between cards `space-y-3`/`4`. Page gutter `px-4`.
- Buttons, chips, segmented tabs, tab bar items are pills; inputs `rounded-2xl`; sheets `rounded-t-3xl`. Tap targets >= 44px.
- Motion: cards rise in (260ms), the hero ring animates once, bars fill 400ms. `prefers-reduced-motion` collapses all durations.

## 6. Components
- **Header:** muted long date, "Hi, Name", round avatar (initial) linking to Me.
- **Hero card (Home):** dark, radial grey highlight + faint dot grid; label, status text, big months number with dimmed unit, progress ring (animated), one line ("$960 of $7,200 goal").
- **Stat tiles:** 2-up compact cards: label + icon, big number, tiny status chip + unit.
- **Widgets:** white card; round icon + label, big number (dimmed cents), one line, "Details" disclosure. Only the economy widget shows a source/as-of footnote.
- **Rows:** round icon, title + muted subline, amount right; status text under the amount only when meaningful (e.g. "Received" in green).
- **Segmented tabs:** black active pill, grey inactive (Plan status, appearance). **Chips:** white pill, black when selected (Pulse age bands).
- **Quick add:** round icon tiles with label and amount beneath; one tap saves, toast Undo deletes.
- **Suggestion card:** risk text only above low, title, one-line reason, "Why?", equal Yes / No / Later.
- **Tab bar:** floating white rounded bar, active item is a black pill behind the icon.
- **Empty states:** soft circle with one icon, one line, one primary action. **Errors:** the message + Retry.
- **Loading:** skeleton of the real layout (dark hero block, two tiles, a card) so a slow first load (AI wording) looks intentional.
- **Desktop frame (>= 768px):** the app renders inside a 390x844 phone frame (dynamic island, status bar, thin bezel), scaled to fit the viewport height. The frame is the containing block for fixed elements, so the tab bar, sheets and toasts stay inside it. A DEMO panel beside it holds the persona switcher, theme toggle and "Start onboarding"; on phones the thin black DEMO strip stays at the top. `?frame=0` turns the frame off. Frame chrome is `aria-hidden`; the panel comes last in DOM order.

## 7. Voice and microcopy

Tone: a friendly peer who knows the numbers. Plain words, contractions, no jargon, no guilt. Educational framing ("a common guideline", not "you must").

| Do | Don't |
|---|---|
| "You're ahead on savings. Next up: a bigger safety net." | "Your emergency fund is dangerously low." |
| "This would leave about 12 days of essentials. Saving $270/month gets you there in 6." | "You can't afford this." |
| "Not now? No problem. Want to tell us why?" (optional chips) | "Are you sure you want to skip this?" |
| "Later, in a week" | "Remind me, I'm busy" (blames user) |
| "Your delivery spend is up 22%. Prices rose 3%, so most of it is volume." | "You overspent on food again." |
| "A bit behind. An extra $40/month gets you back by March." | "You failed to hit this month's target." |
| "Based on common guidelines, 3 to 6 months of essentials is a safe cushion." | "According to FCAC..." (no source names) |
| "Rough numbers are fine. You can fix them later." | "Enter your exact income." |
| "Nothing is linked to your bank." | "Your data is safe with us!" (empty reassurance) |
| "Spent $40, Personal care. Undo" | "Transaction successfully recorded!" |
| "Couldn't read that. Try 'coffee 5' or tap a button." | "Error: parsing failed." |
| "People your age who tried this finished 68% of the time." | "Top savers save 40%. Can you beat them?" |
| "Sleep on it for 24 hours? We'll remind you." | "Warning: high-risk investment!" |
| "You're all caught up." | "You have 0 notifications." |
| "It's your call." | "We recommend you do this immediately." |

Rules: sentence case everywhere; numbers in the first clause; one idea per sentence; reasons <= 2 sentences; never "should" about spending; no emoji in money contexts; avoid "just", "only", "simply".

## 8. Implementation notes
- Semantic utilities only (`bg-card`, `text-muted`, `shadow-soft`, `hero-surface`); no hex in components except the phone bezel.
- Theme toggle sets `light`, `dark` or nothing (system) on `<html>`.
- Icons: inline SVG, 1.6 stroke; ink or muted, status icons may take the status colour; `aria-hidden` when a label is adjacent.
