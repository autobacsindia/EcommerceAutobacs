import { createSupplierFeedbackApi, feedbackDraft, feedbackPaths, feedbackProblem, mustExplain, ratingText, type FeedbackEntry, type FeedbackOptions, type SupplierRating } from '../src/api/supplierFeedback';
import { createMockSupplierFeedbackApi } from '../src/api/supplierFeedbackMock';
import { listRow } from '../src/api/queues';
import type { Http } from '../src/api/http';

const OPTIONS: FeedbackOptions = { criteria: [{ key: 'quality', label: 'Product quality' }, { key: 'delivery', label: 'Delivery time' }], problems: [{ key: 'damaged', label: 'Damaged' }] };
const RATING: SupplierRating = { count: 1, overall: 4, band: 'few', bandLabel: 'Too few to judge', lowCount: 0, problemOrders: 0, lastAt: null, criteria: [] };
const ok = { scores: { quality: 4, delivery: null }, problems: [], comment: '' };

describe('the paths RV web uses', () => {
  test('lists, one order, and the two writes', () => {
    expect(feedbackPaths.orders('waiting', { q: 'AB12', from: '2026-12-01' }, 'c1')).toBe('/supplier-feedback/orders?view=waiting&q=AB12&from=2026-12-01&after=c1');
    expect(feedbackPaths.suppliers({ rating: 'poor' })).toBe('/supplier-feedback/suppliers?rating=poor');
    expect(feedbackPaths.give('o/1', 's1')).toBe('/supplier-feedback/orders/o%2F1/suppliers/s1');
  });
  test('a correction carries its reason and the version it replaces', async () => {
    const put = jest.fn().mockResolvedValue({ entry: { id: 'e1' } });
    await createSupplierFeedbackApi({ put } as unknown as Http).correct({ id: 'e1', rev: 3 }, ok, 'Wrong order');
    expect(put).toHaveBeenCalledWith('/supplier-feedback/entries/e1', { ...ok, reason: 'Wrong order', rev: 3 });
  });
});

describe('the form', () => {
  test('every line needs stars or "can’t say", and at least one must have stars', () => {
    expect(feedbackProblem(ok, OPTIONS)).toBe('');
    expect(feedbackProblem({ ...ok, scores: { quality: 4 } }, OPTIONS)).toContain('Delivery time');
    expect(feedbackProblem({ ...ok, scores: { quality: null, delivery: null } }, OPTIONS)).toMatch(/at least one/);
  });
  test('a low score or a problem needs a comment', () => {
    const low = { ...ok, scores: { quality: 2, delivery: 5 } };
    expect(mustExplain(low)).toBe(true);
    expect(feedbackProblem(low, OPTIONS)).toMatch(/comment/);
    expect(feedbackProblem({ ...ok, problems: ['damaged'] }, OPTIONS)).toMatch(/comment/);
    expect(feedbackProblem({ ...low, comment: 'Broken' }, OPTIONS)).toBe('');
  });
  test('a correction starts from the saved entry and needs a reason', () => {
    const d = feedbackDraft({ scores: [{ key: 'quality', label: '', score: 5 }, { key: 'delivery', label: '', score: null }], problems: [], comment: 'x' } as unknown as FeedbackEntry);
    expect(d).toEqual({ scores: { quality: 5, delivery: null }, problems: [], comment: 'x' });
    expect(feedbackProblem(d, OPTIONS, ' ')).toMatch(/why/);
  });
});

test('the rating always says how many are behind it, and unrated is never 0', () => {
  expect(ratingText(RATING)).toBe('4.0 of 5 · 1 rating');
  expect(ratingText({ ...RATING, count: 0, overall: null, bandLabel: 'No ratings yet' })).toBe('No ratings yet');
});

test('a supplier row keeps the rating only when the server sent one', () => {
  const row = { id: 's', name: 'Om', active: true };
  expect(listRow({ ...row, rating: RATING }).rating).toEqual(RATING);
  expect(listRow(row)).not.toHaveProperty('rating');
});

test('demo mode: rating the second supplier takes the order off the waiting list, and a correction keeps the old version', async () => {
  const api = createMockSupplierFeedbackApi();
  const v = { scores: { quality: 5 }, problems: [], comment: '' };
  await api.give('o1', 's1', v);
  expect((await api.orders('waiting', {})).orders).toHaveLength(1);
  const e = await api.give('o1', 's2', v);
  expect((await api.orders('waiting', {})).orders).toHaveLength(0);
  expect((await api.correct(e, { ...v, scores: { quality: 3 } }, 'Too high')).earlier).toHaveLength(1);
  expect((await api.supplier('s2')).supplier.rating.overall).toBe(3);
});
