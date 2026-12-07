import { createIncentivesApi, incentivePaths } from '../src/api/incentives';
import { createMockIncentivesApi } from '../src/api/incentivesMock';
import { defaultEntryFilters, describeRow, entryQuery, factorsText, pts, pts2, rowNotes, signedPts } from '../src/lib/roavAll';
import { accessFor } from '../src/lib/roles';
import type { Http } from '../src/api/http';

const http = (answer: unknown) => ({ get: async () => answer }) as unknown as Http;

describe('everyone’s Roav Points (accounts, view only)', () => {
  test('the filters start as RV web’s: the 1st of this IST month to today', () => {
    expect(defaultEntryFilters(Date.parse('2026-12-07T10:00:00Z'))).toEqual({ from: '2026-12-01', to: '2026-12-07', person: '', status: '' });
    // 31 Dec 20:00 UTC is already 1 Jan in India.
    expect(defaultEntryFilters(Date.parse('2026-12-31T20:00:00Z'))).toEqual({ from: '2027-01-01', to: '2027-01-01', person: '', status: '' });
  });
  test('the exact reads; empty filters are left out; lists are keyset-paged', () => {
    const f = { from: '2026-12-01', to: '2026-12-07', person: '', status: '' as const };
    expect(entryQuery(f)).toBe('from=2026-12-01&to=2026-12-07');
    expect(incentivePaths.entries({ ...f, person: 'u/1', status: 'reversed' }, 'c 1')).toBe('/incentives/entries?from=2026-12-01&to=2026-12-07&person=u%2F1&status=reversed&cursor=c%201');
    expect(incentivePaths.totals(f)).toBe('/incentives/entries/totals?from=2026-12-01&to=2026-12-07');
    expect(incentivePaths.month('2026-12')).toBe('/incentives/months/2026-12');
    expect(incentivePaths.rows('u1', '2026-12', null)).toBe('/incentives/people/u1/rows?month=2026-12');
    expect(incentivePaths.rows('u1', '2026-12', 'abc')).toBe('/incentives/people/u1/rows?month=2026-12&cursor=abc');
  });
  test('a missing list in the answer is an empty page, never a crash', async () => {
    const f = defaultEntryFilters();
    await expect(createIncentivesApi(http({})).entries(f, null)).resolves.toEqual({ entries: [], nextCursor: null });
    await expect(createIncentivesApi(http({})).statementRows('u1', '2026-12', null)).resolves.toEqual({ rows: [], nextCursor: null });
    await expect(createIncentivesApi(http({ status: 'open' })).month('2026-12')).resolves.toMatchObject({ statements: [], history: [], champion: null });
  });
  test('rows read as on RV web', () => {
    expect(describeRow({ type: 'earn', component: 'core', reason: null })).toBe('Order value');
    expect(describeRow({ type: 'earn', component: 'review', reason: null })).toBe('Google review bonus');
    expect(describeRow({ type: 'earn', component: 'bonus:abc', reason: null, inputs: { label: 'Dash cam push' } })).toBe('Dash cam push');
    expect(describeRow({ type: 'reverse', component: 'core', reason: 'return' })).toBe('Order value — returned');
    expect(describeRow({ type: 'reverse', component: 'extra', reason: 'extra_refund' })).toBe('Extra money received — money going back to the customer');
    expect(describeRow({ type: 'reverse', component: 'order', reason: 'something_new' })).toBe('Paid order bonus — reversed');
    expect(signedPts(38.14)).toBe('+38.14 pts');
    expect(signedPts(-12.5)).toBe('-12.5 pts');
    expect(pts2(1234.567)).toBe('1,234.57');
    expect(pts(141.6)).toBe('142');
    expect(factorsText({ returnFactor: 0.96, ratingFactor: 1 })).toBe('returns ×0.96');
    expect(factorsText({ returnFactor: 1, ratingFactor: 1 })).toBe('—');
    expect(rowNotes({ inputs: { discountPercent: 5, discountKeep: 0.9, isB2B: true, landedLate: true } })).toBe('discount 5.00% (keeps 90%), B2B, paid after month lock');
    expect(rowNotes({})).toBe('');
  });
  test('who sees it: the Accounts team and the admin', () => {
    const staff = (team: 'accounts' | 'sales' | 'marketing') => ({ role: 'staff' as const, staff: { team, teamLabel: team, isHead: true, canSell: team === 'sales' } });
    expect(accessFor(staff('accounts')).roavPointsAll).toBe(true);
    expect(accessFor({ role: 'admin', staff: null }).roavPointsAll).toBe(true);
    expect(accessFor(staff('sales')).roavPointsAll).toBe(false);
    expect(accessFor(staff('marketing')).roavPointsAll).toBe(false);
  });
  test('demo: the person and status filters narrow the list', async () => {
    const api = createMockIncentivesApi();
    const f = defaultEntryFilters();
    expect((await api.entries(f, null)).entries).toHaveLength(3);
    expect((await api.entries({ ...f, person: 'u1', status: 'reversed' }, null)).entries.map((e) => e._id)).toEqual(['e3']);
    expect((await api.statementRows('u2', f.from.slice(0, 7), null)).rows).toHaveLength(1);
  });
});
