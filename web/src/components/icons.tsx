import type { ReactNode } from 'react';
import { CATEGORIES } from '@shared/categories';
import type { TxCategory } from '@shared/categories';

export type IconName =
  | 'house' | 'plus' | 'target' | 'users' | 'user' | 'check' | 'chevron-left' | 'chevron-right' | 'info'
  | 'sparkles' | 'mic' | 'camera' | 'x' | 'trending-up' | 'clock' | 'circle-dashed' | 'circle-check'
  | 'gauge' | 'shield-half' | 'calendar-clock' | 'tag' | 'hourglass' | 'arrow-right' | 'coffee' | 'cart'
  | 'wallet' | 'piggy' | 'chart' | 'landmark' | 'trending-down' | 'alert'
  | 'pencil' | 'sliders'
  // Category icons (names come from shared/categories.ts)
  | 'paycheque' | 'laptop' | 'gov' | 'refund' | 'coins' | 'home' | 'key' | 'receipt' | 'bolt' | 'hammer' | 'spray'
  | 'bag-food' | 'fuel' | 'train' | 'car' | 'wrench' | 'loan' | 'phone' | 'shield' | 'repeat' | 'pill' | 'sparkle'
  | 'baby' | 'book' | 'paw' | 'bag' | 'ticket' | 'plane' | 'gift' | 'heart' | 'bank' | 'percent' | 'dots';

const P = (d: string, k?: string): ReactNode => <path key={k ?? d} d={d} />;

const GLYPHS_BASE: Record<'house' | 'plus' | 'target' | 'users' | 'user' | 'check' | 'chevron-left' | 'chevron-right' | 'info' | 'sparkles' | 'mic' | 'camera' | 'x' | 'trending-up' | 'clock' | 'circle-dashed' | 'circle-check' | 'gauge' | 'shield-half' | 'calendar-clock' | 'tag' | 'hourglass' | 'arrow-right' | 'coffee' | 'cart' | 'wallet' | 'piggy' | 'chart' | 'landmark' | 'trending-down' | 'alert', ReactNode> = {
  house: [P('M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'), P('M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z')],
  plus: [P('M5 12h14'), P('M12 5v14')],
  target: [<circle key="a" cx="12" cy="12" r="10" />, <circle key="b" cx="12" cy="12" r="6" />, <circle key="c" cx="12" cy="12" r="2" />],
  users: [P('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'), <circle key="c" cx="9" cy="7" r="4" />, P('M22 21v-2a4 4 0 0 0-3-3.87'), P('M16 3.13a4 4 0 0 1 0 7.75')],
  user: [P('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'), <circle key="c" cx="12" cy="7" r="4" />],
  check: [P('M20 6 9 17l-5-5')],
  'chevron-left': [P('m15 18-6-6 6-6')],
  'chevron-right': [P('m9 18 6-6-6-6')],
  info: [<circle key="c" cx="12" cy="12" r="10" />, P('M12 16v-4'), P('M12 8h.01')],
  sparkles: [P('M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z')],
  mic: [P('M12 19v3'), P('M19 10v2a7 7 0 0 1-14 0v-2'), <rect key="r" x="9" y="2" width="6" height="13" rx="3" />],
  camera: [P('M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z'), <circle key="c" cx="12" cy="13" r="3" />],
  x: [P('M18 6 6 18'), P('m6 6 12 12')],
  'trending-up': [P('M16 7h6v6'), P('m22 7-8.5 8.5-5-5L2 17')],
  'trending-down': [P('M16 17h6v-6'), P('m22 17-8.5-8.5-5 5L2 7')],
  clock: [<circle key="c" cx="12" cy="12" r="10" />, P('M12 6v6l4 2')],
  'circle-dashed': [<circle key="c" cx="12" cy="12" r="9" strokeDasharray="3 3.5" />],
  'circle-check': [<circle key="c" cx="12" cy="12" r="10" />, P('m9 12 2 2 4-4')],
  gauge: [P('m12 14 4-4'), P('M3.34 19a10 10 0 1 1 17.32 0')],
  'shield-half': [P('M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'), P('M12 22V2')],
  'calendar-clock': [P('M8 2v4'), P('M16 2v4'), <rect key="r" x="3" y="4" width="18" height="18" rx="2" />, P('M3 10h18')],
  tag: [P('M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z'), <circle key="c" cx="7.5" cy="7.5" r=".5" />],
  hourglass: [P('M5 22h14'), P('M5 2h14'), P('M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22'), P('M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2')],
  'arrow-right': [P('M5 12h14'), P('m12 5 7 7-7 7')],
  coffee: [P('M10 2v2'), P('M14 2v2'), P('M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1'), P('M6 2v2')],
  cart: [<circle key="a" cx="8" cy="21" r="1" />, <circle key="b" cx="19" cy="21" r="1" />, P('M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12')],
  wallet: [P('M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1'), P('M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4')],
  piggy: [P('M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z'), P('M16 10h.01')],
  chart: [P('M3 3v16a2 2 0 0 0 2 2h16'), P('M18 17V9'), P('M13 17V5'), P('M8 17v-3')],
  landmark: [P('M10 18v-7'), P('M11.12 2.198a2 2 0 0 1 1.76.006l7.866 3.847c.476.233.31.949-.22.949H3.474c-.53 0-.695-.716-.22-.949z'), P('M14 18v-7'), P('M18 18v-7'), P('M3 22h18'), P('M6 18v-7')],
  alert: [P('M12 8v4'), P('M12 16h.01'), <circle key="c" cx="12" cy="12" r="10" />],
};

const WRENCH = [P('M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z')];

const MORE: Record<Exclude<IconName, keyof typeof GLYPHS_BASE>, ReactNode> = {
  pencil: [P('M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z'), P('m15 5 4 4')],
  sliders: [P('M4 21v-7'), P('M4 10V3'), P('M12 21v-9'), P('M12 8V3'), P('M20 21v-5'), P('M20 12V3'), P('M2 14h4'), P('M10 8h4'), P('M18 16h4')],
  paycheque: [<rect key="r" x="2" y="6" width="20" height="12" rx="2" />, <circle key="c" cx="12" cy="12" r="2" />, P('M6 12h.01'), P('M18 12h.01')],
  laptop: [P('M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16')],
  gov: GLYPHS_BASE.landmark,
  refund: [P('M3 7v6h6'), P('M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13')],
  coins: [<circle key="a" cx="8" cy="8" r="6" />, P('M18.09 10.37A6 6 0 1 1 10.34 18'), P('M7 6h1v4'), P('m16.71 13.88.7.71-2.82 2.82')],
  home: GLYPHS_BASE.house,
  key: [P('M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z'), <circle key="c" cx="16.5" cy="7.5" r=".5" />],
  receipt: [P('M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z'), P('M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8'), P('M12 17.5v-11')],
  bolt: [P('M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z')],
  hammer: [P('m15 12-8.5 8.5a2.12 2.12 0 0 1-3-3L12 9'), P('M17.64 15 22 10.64'), P('m20.91 11.7-1.25-1.25c-.6-.6-.93-1.4-.93-2.25v-.86L16.01 4.6a5.56 5.56 0 0 0-3.94-1.64H9l.92.82A6.18 6.18 0 0 1 12 8.4v1.56l2 2h2.47l2.26 1.91')],
  spray: [P('M3 3h.01'), P('M7 5h.01'), P('M11 7h.01'), P('M3 7h.01'), P('M7 9h.01'), P('M3 11h.01'), <rect key="r" x="15" y="5" width="4" height="4" />, P('m19 9 2 2v10c0 .6-.4 1-1 1h-6c-.6 0-1-.4-1-1V11l2-2'), P('m13 14 8-2'), P('m13 19 8-2')],
  'bag-food': [P('M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2'), P('M7 2v20'), P('M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7')],
  fuel: [P('M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0v-6.998a2 2 0 0 0-.59-1.42L18 5'), P('M14 21V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v16'), P('M2 21h13'), P('M3 9h11')],
  train: [P('M8 6v6'), P('M15 6v6'), P('M2 12h19.6'), P('M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3'), <circle key="a" cx="7" cy="18" r="2" />, P('M9 18h5'), <circle key="b" cx="16" cy="18" r="2" />],
  car: [P('M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2'), <circle key="a" cx="7" cy="17" r="2" />, P('M9 17h6'), <circle key="b" cx="17" cy="17" r="2" />],
  wrench: WRENCH,
  loan: [<rect key="r" x="2" y="5" width="20" height="14" rx="2" />, P('M2 10h20')],
  phone: [<rect key="r" x="5" y="2" width="14" height="20" rx="2" />, P('M12 18h.01')],
  shield: [P('M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z')],
  repeat: [P('m17 2 4 4-4 4'), P('M3 11v-1a4 4 0 0 1 4-4h14'), P('m7 22-4-4 4-4'), P('M21 13v1a4 4 0 0 1-4 4H3')],
  pill: [P('m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z'), P('m8.5 8.5 7 7')],
  sparkle: GLYPHS_BASE.sparkles,
  baby: [P('M9 12h.01'), P('M15 12h.01'), P('M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5'), P('M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1')],
  book: [P('M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20')],
  paw: [<circle key="a" cx="11" cy="4" r="2" />, <circle key="b" cx="18" cy="8" r="2" />, <circle key="c" cx="20" cy="16" r="2" />, P('M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z')],
  bag: [P('M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z'), P('M3 6h18'), P('M16 10a4 4 0 0 1-8 0')],
  ticket: [P('M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z'), P('M13 5v2'), P('M13 17v2'), P('M13 11v2')],
  plane: [P('M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z')],
  gift: [<rect key="r" x="3" y="8" width="18" height="4" rx="1" />, P('M12 8v13'), P('M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7'), P('M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5')],
  heart: [P('M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5')],
  bank: GLYPHS_BASE.landmark,
  percent: [P('M19 5 5 19'), <circle key="a" cx="6.5" cy="6.5" r="2.5" />, <circle key="b" cx="17.5" cy="17.5" r="2.5" />],
  dots: [<circle key="a" cx="12" cy="12" r="1" />, <circle key="b" cx="19" cy="12" r="1" />, <circle key="c" cx="5" cy="12" r="1" />],
};

const GLYPHS: Record<IconName, ReactNode> = { ...GLYPHS_BASE, ...MORE };

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  title?: string;
}

export function Icon({ name, size = 20, className, title }: IconProps): ReactNode {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}
      strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className ?? ''}`}
      aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title}
    >
      {GLYPHS[name]}
    </svg>
  );
}

export function categoryIcon(category: TxCategory): IconName {
  return (CATEGORIES[category] ?? CATEGORIES.other).icon;
}
