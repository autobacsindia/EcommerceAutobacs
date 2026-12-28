/** List filters send RV web's own query names, and never a choice the open list does not offer. */
import { filterQuery, isNarrowed, listFilters } from '../src/lib/listFilters';
import { queuePaths } from '../src/api/queues';
import { teamPaths } from '../src/api/teams';
import { orderListPath } from '../src/api/orders';
import { customerMoneyPaths } from '../src/api/customerMoney';

const TODAY = '2027-01-03';

test('search text and picks become the query; days are India dates, both ends included', () => {
  expect(filterQuery(listFilters.returns(), { reason: 'missing_part', origin: 'staff', days: 'week', sort: 'oldest' }, '  RT-0091 ', TODAY))
    .toEqual({ q: 'RT-0091', sort: 'oldest', reason: 'missing_part', origin: 'staff', from: '2026-12-28', to: '2027-01-03' });
});

test('a pick the list does not offer is dropped: another tab, or an unknown value', () => {
  expect(filterQuery(listFilters.workQueue(true), { eta: 'overdue' }, '', TODAY)).toEqual({ eta: 'overdue' });
  expect(filterQuery(listFilters.workQueue(false), { eta: 'overdue' }, '', TODAY)).toEqual({});
  expect(filterQuery(listFilters.paidOrders(), { source: 'nonsense', paid: 'paid' }, '', TODAY)).toEqual({});
});

test('salesman and raised-by show only when the server sent names (it sends none to a seller)', () => {
  const keys = (d: { key: string }[]) => d.map((x) => x.key);
  expect(keys(listFilters.salesOrders({ sellers: [] }))).not.toContain('seller');
  expect(keys(listFilters.salesOrders({ sellers: [{ value: 'a', label: 'A' }] }))).toContain('seller');
  expect(keys(listFilters.payments({}))).toEqual(['sort', 'kind', 'days']);
  expect(keys(listFilters.payments({ people: [{ value: 'a', label: 'A' }] }, true))).toEqual(['sort', 'kind', 'by', 'method', 'days']);
});

test('long text is cut to what the server accepts; an order alone hides nothing', () => {
  expect(filterQuery([], {}, 'x'.repeat(90)).q).toHaveLength(60);
  expect(isNarrowed({ sort: 'oldest' })).toBe(false);
  expect(isNarrowed({ q: 'a' })).toBe(true);
});

test('a filter can never change which list, page or scope is asked for', () => {
  const bad = { queue: 'refund', status: 'paid', cursor: 'x', scope: 'mine', view: 'in' };
  expect(queuePaths.returns('review', 'c1', { ...bad, q: 'a' })).toBe('/staff/returns?queue=review&status=paid&cursor=c1&scope=mine&view=in&q=a');
  expect(teamPaths.payments('to_pay', 'c1', bad)).toContain('status=to_pay&cursor=c1');
  expect(customerMoneyPaths.out({ status: 'paid', filters: bad })).toContain('scope=all');
});

test('order lists carry the filters next to their stage and page', () => {
  expect(orderListPath('processing', { filters: { source: 'sales', q: 'asha' }, cursor: 'c2' })).toBe('/staff/orders/paid?source=sales&q=asha&stage=processing&cursor=c2');
});
