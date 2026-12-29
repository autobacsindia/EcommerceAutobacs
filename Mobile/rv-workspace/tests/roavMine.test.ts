import { teamPaths, type PointsPolicy, type RoavLine, type RoavOrder, type RoavOrderPage } from '../src/api/teams';
import { lineText, orderFacts, orderRows, orderSplit, portionsLine, ratingLine, returnsLine, reviewRowText, signed, totalsLines } from '../src/lib/roavMine';

const rating: PointsPolicy['rating'] = { minCount: 5, highAvg: 4.5, highMultiplier: 1.1, lowAvg: 3, lowMultiplier: 0.9 };
const st = { orders: 10, returnedOrders: 1, returnRate: 10.04, returnFactor: 1, ratingCount: 6, ratingAvg: 4.6, ratingFactor: 1.1, ledgerPoints: 100, finalPoints: 110 };
const order = (p: Partial<RoavOrder> = {}): RoavOrder => ({ order: 'a', orderNumber: 'AB-1', date: null, customerName: 'A', valueExGst: 1000, points: 1, status: 'counted', ...p });

test('each part asks for the same month', () => {
  expect(teamPaths.roavMine('totals', '2026-12')).toBe('/incentives/me/totals?month=2026-12');
  expect(teamPaths.roavMine('ratings', '2026-12')).toBe('/incentives/me/ratings?month=2026-12');
  expect(teamPaths.roavMine('reviews')).toBe('/incentives/me/reviews');
});

test('returns and rating checks', () => {
  expect(returnsLine(null)).toBe('No orders yet');
  expect(returnsLine(st)).toBe('1 of 10 orders returned (10%): no reduction');
  expect(returnsLine({ ...st, returnFactor: 0.8 })).toMatch(/points ×0.8$/);
  expect(ratingLine(null, rating)).toBe('0 of 5 ratings needed, no change yet');
  expect(ratingLine(st, rating)).toBe('Average 4.6: bonus ×1.1. Applied ×1.1');
  expect(ratingLine({ ...st, ratingAvg: 2.5, ratingFactor: 0.9 }, rating)).toMatch(/reduced ×0.9/);
  expect(ratingLine({ ...st, ratingAvg: 4, ratingFactor: 1 }, rating)).toBe('Average 4: no change');
});

test('order lines say what was earned and why it was taken back', () => {
  const l = (p: Partial<RoavLine>): RoavLine => ({ _id: '1', type: 'earn', component: 'core', points: 1, reason: null, eventAt: '', ...p });
  expect(lineText(l({ rev: 2 }), '2026-12')).toBe('Order value (recalculated)');
  expect(lineText(l({ component: 'bonus:x', label: 'Lift kit', landedLate: true }), '2026-12')).toBe('Lift kit · paid after month close');
  expect(lineText(l({ type: 'reverse', reason: 'return', earnMonth: '2026-11' }), '2026-12')).toBe('Order value: returned, from November 2026');
  expect(lineText(l({ type: 'reverse', component: 'order', reason: 'something_new', earnMonth: '2026-12' }), '2026-12')).toBe('Paid order bonus: reversed');
});

test('order facts; an older server without the split shows none', () => {
  expect(orderFacts(order({ discountPercent: 3, discountKeep: 0.85, isB2B: true, specialSourcing: true }))).toBe('₹1,000 before GST · 3.00% off (keeps 85%) · B2B · Special sourcing (keeps 75%)');
  expect([orderFacts(order({ valueExGst: null })), orderSplit(order()), portionsLine(order())]).toEqual(['', '', '']);
  expect(orderSplit(order({ basePoints: 10.5, bonusPoints: -5 }))).toBe('10.5 points, -5 bonus');
  expect(portionsLine(order({ portions: [{ from: 0, to: 500, multiplier: 1 }] }))).toBe('');
  expect(portionsLine(order({ portions: [{ from: 0, to: 500, multiplier: 1.2 }] }))).toMatch(/₹0 to ₹500 ×1.2/);
  expect([signed(2), signed(0), signed(-1.255)]).toEqual(['+2', '0', '-1.26']);
});

test('waiting orders come first and once, however many pages carry them', () => {
  const pending = [{ order: 'p', orderNumber: 'AB-9', date: '', customerName: '' }];
  const page = (id: string): RoavOrderPage => ({ orders: [order({ order: id })], nextCursor: null, pending, ratingDetails: true });
  expect(orderRows([page('a'), page('b')]).map((r) => r.o.order)).toEqual(['p', 'a', 'b']);
  expect(orderRows([])).toEqual([]);
});

test('totals and Google review rows', () => {
  const t = { points: 10, bonusPoints: 0, reviewPoints: 0, reversedPoints: -3, orders: 1, reversedOrders: 0, orderValue: 5000, pendingOrders: 0, pendingCapped: false };
  expect(totalsLines(t)).toEqual(['10 points before multipliers · 1 order · ₹5,000 before GST']);
  expect(totalsLines({ ...t, pendingOrders: 50, pendingCapped: true, reversedOrders: 2, reviewPoints: 20 })).toHaveLength(4);
  const r = { id: '1', type: 'earn' as const, points: 5, reason: null, at: '', stars: 5, customerName: 'Joy', orderNumber: '', earnMonth: null };
  expect(reviewRowText(r, '2026-12')).toBe('Google review bonus · Joy · 5 stars');
  expect(reviewRowText({ ...r, type: 'reverse', reason: 'review_unverified', earnMonth: '2026-11' }, '2026-12')).toBe('Google review bonus: unverified · Joy · 5 stars · from November 2026');
});
