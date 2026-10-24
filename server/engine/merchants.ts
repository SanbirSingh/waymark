// Merchant normalisation: one stable key per brand so corrections and quick-add learn across
// card-terminal noise ("SQ *TIMS 4432", "Tim Hortons #1234", "TIM HORTONS 0815 TORONTO ON").

/** Payment-processor prefixes that card statements put before the merchant name. */
const PROCESSOR_PREFIX = /^(?:sq|tst|sp|pp|paypal|py|clv|ckc)\s*\*\s*/i;
const PROVINCE_CODES = new Set(['ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt']);
/** Common short forms → canonical brand key. Small on purpose; corrections teach the rest. */
const ALIASES: Record<string, string> = {
  tims: 'tim hortons', timhortons: 'tim hortons', 'tim horton s': 'tim hortons', 'tim horton': 'tim hortons',
  mcd: 'mcdonalds', 'mc donalds': 'mcdonalds', sbux: 'starbucks', 'starbucks coffee': 'starbucks',
  skip: 'skipthedishes', 'skip the dishes': 'skipthedishes', 'uber eats': 'ubereats', amzn: 'amazon',
  'amazon ca': 'amazon', 'amazon com': 'amazon', 'amzn mktp ca': 'amazon', 'amzn mktp': 'amazon',
};

function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/**
 * Stable lower-case key for a merchant string: strips processor prefixes, everything from a store/branch
 * number onward, any other token containing digits, punctuation (apostrophes join words: "McDonald's" → "mcdonalds"), and a
 * trailing province code; then maps a few known short forms. Empty input → 'unknown'.
 */
export function merchantKey(merchant: string): string {
  let text = stripAccents(merchant).toLowerCase().trim();
  text = text.replace(PROCESSOR_PREFIX, '');
  text = text.replace(/['’]/g, '').replace(/[^a-z0-9&]+/g, ' ');
  const raw = text.split(' ').filter((t) => t.length > 0);
  // A store/branch number ends the brand name: "tim hortons 0815 toronto on" → "tim hortons".
  const cut = raw.findIndex((t, i) => i > 0 && /\d/.test(t));
  let tokens = (cut > 0 ? raw.slice(0, cut) : raw).filter((t) => !/\d/.test(t));
  if (tokens.length > 1 && PROVINCE_CODES.has(tokens[tokens.length - 1] ?? '')) tokens = tokens.slice(0, -1);
  const key = tokens.join(' ').slice(0, 60).trim();
  if (key.length === 0) return 'unknown';
  return ALIASES[key] ?? ALIASES[key.replace(/ /g, '')] ?? key;
}

/** Human-readable merchant for buttons: no processor prefix or store numbers; ALL-CAPS → Title Case. */
export function displayMerchant(merchant: string): string {
  let text = merchant.trim().replace(PROCESSOR_PREFIX, '').replace(/#\s*\d+/g, '').replace(/\s\d{3,}\b.*$/, '');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length === 0) return merchant.trim();
  const isAllCaps = text === text.toUpperCase() && /[A-Z]/.test(text);
  if (!isAllCaps) return text;
  // A lone short word is usually an acronym (LCBO, IGA, SAQ); otherwise title-case each word.
  if (!text.includes(' ') && text.length <= 4) return text;
  return text.split(' ').map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
}
