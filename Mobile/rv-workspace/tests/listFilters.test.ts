/** List filters send RV web's own query names, and never a choice the open list does not offer. */
import { amountQuery, filterQuery, isNarrowed, listFilters } from '../src/lib/listFilters';
import { queuePaths } from '../src/api/queues';
import { teamPaths } from '../src/api/teams';
import { orderListPath } from '../src/api/orders';
import { marketingPaths } from '../src/api/marketing';
import { filterQ } from '../src/api/tasks';
import { messagesPath, NO_MESSAGE_FILTERS } from '../src/api/customerMessages';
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

test('marketing lists send the names their pages take', () => {
  const orders = filterQuery(listFilters.siteOrders(), { status: 'shipped', seller: 'website', days: 'today' }, 'AB-1', TODAY);
  expect(marketingPaths.orders(1, 'AB-1', orders)).toBe('/orders/admin/all?search=AB-1&page=1&limit=20&sortBy=listDate&sortOrder=desc&status=shipped&seller=website&startDate=2027-01-03&endDate=2027-01-03');
  const leads = filterQuery(listFilters.siteLeads(), { sort: 'score', hasPurchased: 'false', days: 'yesterday' }, '', TODAY);
  expect(marketingPaths.leads(2, 'all', 'active', '', leads)).toBe('/leads?assignment=all&bucket=active&sort=score&hasPurchased=false&createdFrom=2027-01-02&createdTo=2027-01-02&page=2');
});

test('tasks: a person is sent in the team view only', () => {
  expect(filterQ({ view: 'team', assignee: 'u1', sort: 'newest' })).toBe('&state=open&sort=newest&assignee=u1');
  expect(filterQ({ view: 'mine', assignee: 'u1' })).toBe('&state=open');
});

test('messages to customers: order number, type and order', () => {
  expect(messagesPath({ ...NO_MESSAGE_FILTERS, order: ' AB-10391 ', type: 'order_shipped', sort: 'oldest' }, 'c1')).toBe('/customer-messages?order=AB-10391&type=order_shipped&sort=oldest&cursor=c1');
});

test('past sales: the salesman filter is only for those who manage every sale', () => {
  const people = [{ id: 'u1', name: 'Asha', current: true }, { id: 'u9', name: 'Anil', current: false }];
  expect(filterQuery(listFilters.pastSales(), { seller: 'u9' }, '', TODAY)).toEqual({});
  expect(filterQuery(listFilters.pastSales(people), { seller: 'u9' }, '', TODAY)).toEqual({ seller: 'u9' });
  expect(filterQuery(listFilters.pastSales([]), { seller: 'none' }, '', TODAY)).toEqual({ seller: 'none' });
  expect(listFilters.pastSales(people).find((d) => d.key === 'seller')?.options.map((o) => o.label)).toEqual(['No salesman', 'Asha', 'Anil (former)']);
});

test('a half-typed amount is never sent', () => {
  expect(amountQuery(' 500 ', '1000.50')).toEqual({ min: '500', max: '1000.50' });
  expect(amountQuery('0', '')).toEqual({ min: '0' });
  expect(amountQuery('5.', '1.2.3')).toEqual({});
  expect(amountQuery('-5', 'abc')).toEqual({});
});

test('quotations: the follow-up order is offered and sent on the On hold tab only', () => {
  const picked = { sort: 'follow_up' };
  expect(filterQuery(listFilters.quotations({}, true), picked, '', TODAY)).toEqual({ sort: 'follow_up' });
  expect(filterQuery(listFilters.quotations(), picked, '', TODAY)).toEqual({});
});
