/** The words for what the server sends. A word this app does not know is shown as it is. Pure. */
import type { LineState, ShopSort, Stock } from './types';

export type Tone = 'good' | 'wait' | 'bad' | 'plain';
export type Label = { text: string; tone: Tone };

export const plain = (code: unknown): string => {
  const s = String(code ?? '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Not known yet';
};
const from = (map: Record<string, Label>, code: string): Label => (Object.hasOwn(map, code) ? map[code] : { text: plain(code), tone: 'plain' });

const STOCK: Record<string, Label> = { in: { text: 'In stock', tone: 'good' }, low: { text: 'Low stock', tone: 'wait' }, out: { text: 'Out of stock', tone: 'bad' } };
export const stockLabel = (s: Stock) => from(STOCK, s);

const QUOTE: Record<string, Label & { hint: string }> = {
  requested: { text: 'Sent to sales', tone: 'wait', hint: 'Our sales team is checking your order. The prices below can still change.' },
  ready: { text: 'Ready to accept', tone: 'good', hint: 'These are the final prices. Accept to place the order.' },
  updating: { text: 'Being changed', tone: 'wait', hint: 'Our sales team is changing this quote. Below is the last version they sent. You can accept once the new one is ready.' },
  expired: { text: 'Expired', tone: 'bad', hint: 'This quote is too old to accept. Ask our sales team for a new one.' },
  cancelled: { text: 'Cancelled', tone: 'bad', hint: 'This quote was cancelled.' },
  accepted: { text: 'Accepted', tone: 'good', hint: 'You accepted this quote.' },
};
export const quoteLabel = (s: string): Label & { hint: string } => (Object.hasOwn(QUOTE, s) ? QUOTE[s] : { text: plain(s), tone: 'plain', hint: '' });

const ORDER: Record<string, Label> = {
  awaiting_payment: { text: 'Waiting for payment', tone: 'wait' }, processing: { text: 'Being prepared', tone: 'wait' }, shipped: { text: 'Shipped', tone: 'good' },
  delivered: { text: 'Delivered', tone: 'good' }, returned: { text: 'Returned', tone: 'plain' }, cancelled: { text: 'Cancelled', tone: 'bad' },
};
export const orderLabel = (s: string) => from(ORDER, s);

const PAYMENT: Record<string, Label> = {
  paid: { text: 'Paid', tone: 'good' }, pending: { text: 'Not paid yet', tone: 'wait' }, failed: { text: 'Payment failed', tone: 'bad' },
  refunded: { text: 'Refunded', tone: 'plain' }, cancelled: { text: 'Payment cancelled', tone: 'plain' }, expired: { text: 'Payment expired', tone: 'bad' },
};
export const paymentLabel = (s: string) => from(PAYMENT, s);

const STEP: Record<string, string> = { placed: 'Order placed', preparing: 'Being prepared', packed: 'Packed', shipped: 'With the courier', delivered: 'Delivered' };
export const stepLabel = (k: string) => (Object.hasOwn(STEP, k) ? STEP[k] : plain(k));

const LINE: Record<LineState, string> = {
  ok: '', out_of_stock: 'Out of stock', unavailable: 'No longer sold', ask_for_price: 'No price yet. Ask our sales team.',
};
export const lineProblem = (s: LineState): string => (Object.hasOwn(LINE, s) ? LINE[s] : plain(s));

export const skipReason = (r: string) => (r === 'cart_full' ? 'Your cart is full' : lineProblem(r as LineState) || plain(r));

const day = (iso: string | null | undefined, opts: Intl.DateTimeFormatOptions) => {
  // "2026-12-22" is a calendar day in India, not midnight in London.
  const t = iso ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00+05:30` : iso) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-IN', { ...opts, timeZone: 'Asia/Kolkata' }) : '';
};
export const dayLabel = (iso: string | null | undefined) => day(iso, { day: 'numeric', month: 'short', year: 'numeric' });
export const products = (n: number) => `${n} product${n === 1 ? '' : 's'}`;
export const SORTS: { value: ShopSort; label: string }[] = [
  { value: 'relevance', label: 'Best match' }, { value: 'newest', label: 'Newest first' }, { value: 'name', label: 'Name, A to Z' },
];
