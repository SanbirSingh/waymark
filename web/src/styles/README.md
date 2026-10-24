# Ask Luca styles (v3)

- `tokens.css`: tokens. Import order in `src/index.css`: `@import "tailwindcss"; @import "./styles/tokens.css";`
- Canvas `bg-surface` (soft grey), floating cards `bg-card rounded-3xl shadow-soft`, text `text-ink` / `text-muted`, primary pill `bg-brand text-on-brand`.
- The dark hero card: `hero-surface` utility; text on it uses `text-on-hero`, `text-hero-muted`, status `text-hero-positive|caution|negative`, ring tracks `stroke-hero-track`.
- Colour only for meaning: `text-positive|caution|negative` with an icon and a label; never a tinted card.
- Data marks: `bg-bar-1` (ink), `bg-bar-2`, `bg-bar-3`; tracks `bg-border`.
- Font: Plus Jakarta Sans via `index.html`; money gets the `money` utility (tabular numerals).
- Dark mode: `.dark` on `<html>` or the OS preference unless `.light` is set; no `dark:` variants needed.
- Utilities: `money`, `shadow-soft`, `hero-surface`, `skeleton`, `animate-rise`.
- Desktop phone frame: `components/PhoneFrame.tsx` (`?frame=0` disables it).
