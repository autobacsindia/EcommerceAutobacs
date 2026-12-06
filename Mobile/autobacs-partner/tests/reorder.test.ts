import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReorder, loadReorder, shareText, suggestedQty, toReorderItem, type ReorderItem } from '../src/lib/reorder.ts';
import type { Listing } from '../src/api/types.ts';

let n = 0;
const listing = (over: Record<string, unknown> = {}, stock: Record<string, unknown> = {}): Listing => {
  n += 1;
  return {
    id: `l${n}`, title: `Item ${n}`, brand: '', sku: '', partNumber: '', status: 'live', variants: [],
    stock: { tracked: true, qty: 0, lowAt: 0, state: 'out', ...stock }, ...over,
  } as unknown as Listing;
};

test('suggested quantity: back to twice the low level, never a guess', () => {
  assert.equal(suggestedQty(0, 0), null);
  assert.equal(suggestedQty(0, 3), 6);
  assert.equal(suggestedQty(5, 5), 5);
  assert.equal(suggestedQty(7, 3), 1); // never 0 or negative
  assert.equal(suggestedQty(-2, 3), 6);
});

test('only counted, not-withdrawn products that are out or low are listed', () => {
  assert.equal(toReorderItem(listing({}, { tracked: false, state: 'untracked' })), null);
  assert.equal(toReorderItem(listing({}, { qty: 9, lowAt: 5, state: 'ok' })), null);
  assert.equal(toReorderItem(listing({ status: 'withdrawn' })), null);
  assert.equal(toReorderItem({ ...listing(), stock: undefined } as unknown as Listing), null);
  const low = toReorderItem(listing({ title: 'Pads', brand: 'Bosch', partNumber: 'P1' }, { qty: 2, lowAt: 5, state: 'low' }));
  assert.deepEqual(low && { state: low.state, qty: low.qty, suggestedQty: low.suggestedQty, brand: low.brand }, { state: 'low', qty: 2, suggestedQty: 8, brand: 'Bosch' });
  const out = toReorderItem(listing({ status: 'draft' }));
  assert.deepEqual(out && { state: out.state, suggestedQty: out.suggestedQty }, { state: 'out', suggestedQty: null });
  // Only the supplier's own count fields come through — no price of any kind.
  assert.deepEqual(Object.keys(low!).sort(), ['brand', 'id', 'lowAt', 'partNumber', 'qty', 'sku', 'state', 'suggestedQty', 'title', 'variants']);
});

test('order: out first, then fewest left, then name; a repeat is dropped', () => {
  const a = listing({ title: 'B low 3' }, { qty: 3, lowAt: 4, state: 'low' });
  const b = listing({ title: 'Out' });
  const c = listing({ title: 'A low 3' }, { qty: 3, lowAt: 4, state: 'low' });
  const d = listing({ title: 'Low 1' }, { qty: 1, lowAt: 4, state: 'low' });
  assert.deepEqual(buildReorder([a, b, c, d, a]).map((x) => x.title), ['Out', 'Low 1', 'A low 3', 'B low 3']);
});

test('share text', () => {
  const it = (over: Partial<ReorderItem>): ReorderItem => ({ id: 'x', title: 'X', brand: '', sku: '', partNumber: '', qty: 1, lowAt: 2, state: 'low', suggestedQty: 3, variants: [], ...over });
  const day = new Date('2026-11-29T06:00:00Z');
  assert.equal(shareText([], { company: 'Acme', date: day }), 'Reorder list — Acme (29 Nov 2026)\nNothing to reorder: every tracked product is above its low-stock level.');
  const text = shareText([
    it({ title: 'Out', brand: 'Osram', partNumber: 'H4', sku: 'IGNORED', qty: 0, state: 'out', suggestedQty: null, lowAt: 0 }),
    it({ title: 'Low 1', sku: 'S-1', variants: [{ name: 'Red', sku: 'R', qty: 0 }, { name: 'Blue', sku: '', qty: 1 }, { name: 'Green', sku: '', qty: 9 }] }),
  ], { company: '', more: true, date: day });
  assert.deepEqual(text.split('\n'), [
    '*Reorder list* (29 Nov 2026)',
    '',
    '1. Out (Osram H4): OUT of stock',
    '2. Low 1 (S-1): 1 left (low at 2) → order 3',
    '   - Red (R): none',
    '   - Blue: 1 left',
    '',
    'Showing the first 2. Open the app for the rest.',
    '',
    '2 products · from Autobacs Partner',
  ]);
  assert.match(shareText([it({})], { date: day }), /1 product · from Autobacs Partner$/);
});

test('loading: out pages then low pages, every cursor followed, bounded', async () => {
  const outs = Array.from({ length: 5 }, (_, i) => listing({ title: `Out ${i}` }));
  const lows = Array.from({ length: 5 }, (_, i) => listing({ title: `Low ${i}` }, { qty: 1, lowAt: 3, state: 'low' }));
  const calls: string[] = [];
  const fetchPage = async ({ stock, cursor, limit }: { stock: 'out' | 'low'; cursor: string | null; limit: number }) => {
    calls.push(`${stock}:${cursor ?? '-'}`);
    const all = stock === 'out' ? outs : lows;
    const start = cursor ? Number(cursor) : 0;
    return { items: all.slice(start, start + limit), nextCursor: start + limit < all.length ? String(start + limit) : null };
  };
  const full = await loadReorder(fetchPage, 200, 2);
  assert.equal(full.items.length, 10);
  assert.equal(full.more, false);
  assert.deepEqual(calls, ['out:-', 'out:2', 'out:4', 'low:-', 'low:2', 'low:4']);
  assert.equal(full.items[0].state, 'out');

  calls.length = 0;
  const capped = await loadReorder(fetchPage, 4, 2);
  assert.equal(capped.items.length, 4);
  assert.equal(capped.more, true);
  assert.deepEqual(calls, ['out:-', 'out:2']); // stopped at the cap: no more requests

  // A server that keeps handing back a cursor with no rows cannot spin the loop.
  let spins = 0;
  const stuck = await loadReorder(async () => { spins += 1; return { items: [], nextCursor: 'again' }; }, 200, 50);
  assert.deepEqual(stuck, { items: [], more: false });
  assert.equal(spins, 2);

  await assert.rejects(loadReorder(async () => { throw new Error('offline'); }), /offline/);
});
