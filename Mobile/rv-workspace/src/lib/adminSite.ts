/**
 * Words and small rules for customer reels, press coverage and the Carkart trade
 * price (RV web admin/reels, admin/media, TradePricePanel). Pure, tested in
 * tests/adminSite.test.ts. The server checks every one again.
 */
import type { PressBody, PressItem, Reel, ReelStatus, TradeBody, TradeEntry, TradePrice, TradeRowBody } from '../api/adminSite';
import { sameWords } from './sendOnce';

// ── reels ──

export const REEL_TABS: { value: ReelStatus; label: string; empty: string }[] = [
  { value: 'pending', label: 'Waiting', empty: 'No reels are waiting for review' },
  { value: 'approved', label: 'Live', empty: 'No reels are live yet' },
  { value: 'rejected', label: 'Rejected', empty: 'No rejected reels' },
  { value: 'removed', label: 'Removed', empty: 'No removed reels' },
  { value: 'processing', label: 'Converting', empty: 'No videos are being converted right now' },
];
export const REJECT_REASONS = [
  'Video is blurry or too dark', 'Product is not shown clearly', 'Wrong product tagged', 'Inappropriate content', 'Contains another brand or contact details',
];
export const REJECT_MAX = 300;
export const rejectReason = (preset: string, note: string) => [preset, note.trim()].filter(Boolean).join('. ').slice(0, REJECT_MAX);

/** The steps the server allows from here. A rejected reel with no video could not be converted, so it can never go live. */
export const reelSteps = (r: Pick<Reel, 'status' | 'mp4Url'>) => ({
  approve: r.status === 'pending' || (r.status === 'rejected' && !!r.mp4Url),
  reject: r.status === 'pending',
  remove: r.status === 'approved',
});
export const noVideoText = (status: ReelStatus) => (status === 'processing'
  ? 'Converting this video so it plays on every phone. This takes a minute or two.'
  : status === 'rejected' ? 'This video could not be converted, so there is nothing to play.' : 'Video is not available.');
export const REEL_STOCK: Record<string, string> = { in: 'In stock', low: 'Low stock', out: 'Out of stock', backorder: 'On backorder' };

// ── press coverage ──

export type PressDraft = Omit<PressBody, 'tilt' | 'order'> & { tilt: string; order: string };
export const EMPTY_PRESS: PressDraft = { publication: '', date: '', headline: '', excerpt: '', url: '', image: '', tilt: '', tape: '', order: '0', featured: false, status: 'published' };
export const pressDraftOf = (p: PressItem): PressDraft => ({
  publication: p.publication, date: p.date || '', headline: p.headline, excerpt: p.excerpt || '', url: p.url, image: p.image || '',
  tilt: p.tilt == null ? '' : String(p.tilt), tape: p.tape || '', order: String(p.order ?? 0), featured: !!p.featured, status: p.status,
});
const isLink = (s: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(s);

export function pressBody(d: PressDraft): { body: PressBody | null; errors: Partial<Record<keyof PressDraft, string>> } {
  const errors: Partial<Record<keyof PressDraft, string>> = {};
  const [publication, headline, url, image] = [d.publication, d.headline, d.url, d.image].map((s) => s.trim());
  if (!publication) errors.publication = 'Enter the publication.';
  if (!headline) errors.headline = 'Enter the headline.';
  if (!isLink(url)) errors.url = 'Enter the full link of the article, starting with https://';
  if (image && !isLink(image)) errors.image = 'Enter the full link of the picture, starting with https://';
  const tilt = d.tilt.trim() ? Number(d.tilt) : null;
  if (tilt !== null && !(tilt >= -5 && tilt <= 5)) errors.tilt = 'A number from -5 to 5, or empty.';
  const order = Number(d.order.trim() || '0');
  if (!Number.isInteger(order)) errors.order = 'A whole number.';
  if (Object.keys(errors).length) return { body: null, errors };
  return { body: { publication, date: d.date.trim(), headline, excerpt: d.excerpt.trim(), url, image, tilt, tape: d.tape, order, featured: d.featured, status: d.status }, errors };
}
/** The cards already saved for this article, to tell whether a lost "Add" arrived. */
export const samePress = (rows: PressItem[], b: Pick<PressBody, 'headline' | 'url'>) =>
  rows.filter((p) => p.url === b.url && sameWords(p.headline) === sameWords(b.headline)).map((p) => p._id);
export function searchPress(rows: PressItem[], q: string): PressItem[] {
  const s = q.trim().toLowerCase();
  return s ? rows.filter((p) => `${p.headline} ${p.publication}`.toLowerCase().includes(s)) : rows;
}

// ── Carkart trade price ──

export const MAX_BREAKS = 5; // utils/tradePrice.js checks this too
/** The key of the product's own row (a product without models). */
export const PRODUCT_ROW = 'product';
export type TradeRow = { price: string; breaks: { qty: string; price: string }[] };
export type TradeRows = Record<string, TradeRow>;
export const EMPTY_TRADE: TradeRow = { price: '', breaks: [] };

const toRow = (e: TradeEntry): TradeRow => ({ price: e.price != null ? String(e.price) : '', breaks: e.breaks.map((b) => ({ qty: String(b.minQty), price: String(b.price) })) });
export const tradeRows = (t: TradePrice): TradeRows => ({ [PRODUCT_ROW]: toRow(t), ...Object.fromEntries(t.variants.map((v) => [v.variantId, toRow(v)])) });
/** Sent as typed, empty lines dropped: the server says what is wrong. */
const rowBody = (r: TradeRow): TradeRowBody => ({
  price: r.price.trim(),
  breaks: r.breaks.filter((b) => b.qty.trim() || b.price.trim()).map((b) => ({ minQty: b.qty.trim(), price: b.price.trim() })),
});
/** `modelIds` null = a product without models. */
export const tradeBody = (rows: TradeRows, modelIds: string[] | null): TradeBody => (modelIds
  ? { variants: modelIds.map((variantId) => ({ variantId, ...rowBody(rows[variantId] ?? EMPTY_TRADE) })) }
  : rowBody(rows[PRODUCT_ROW] ?? EMPTY_TRADE));

const rowText = (r: TradeRowBody) => (r.price ? [`₹${r.price}`, ...r.breaks.map((b) => `${b.minQty} or more ₹${b.price}`)].join(', ') : 'Ask for price');
/** Each price that changes, from and to, for the question before saving. */
export function tradeChanges(rows: TradeRows, saved: TradePrice, models: { id: string; label: string }[] | null): string[] {
  const was = tradeRows(saved);
  return (models ?? [{ id: PRODUCT_ROW, label: '' }]).flatMap(({ id, label }) => {
    const [from, to] = [was, rows].map((s) => rowText(rowBody(s[id] ?? EMPTY_TRADE)));
    return from === to ? [] : [`${label ? `${label}: ` : ''}from ${from} to ${to}`];
  });
}
export const sameTrade = (a: TradePrice, b: TradePrice) => {
  const key = (t: TradePrice) => JSON.stringify([toRow(t), [...t.variants].sort((x, y) => x.variantId.localeCompare(y.variantId)).map((v) => [v.variantId, toRow(v)])]);
  return key(a) === key(b);
};
