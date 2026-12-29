/** List filters send RV web's own query names, and never a choice the open list does not offer. */
import { amountQuery, filterQuery, isNarrowed, listFilters, rangeProblem } from '../src/lib/listFilters';
import { foreignText, loadedCount, resultText } from '../src/lib/listResult';
import { createFilterChoices } from '../src/api/filterChoices';
import { ApiError, type Http } from '../src/api/http';
import { buyerTag, paymentChip } from '../src/lib/orders';
import { queuePaths } from '../src/api/queues';
import { teamPaths } from '../src/api/teams';
import { createOrdersApi, orderListPath } from '../src/api/orders';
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
  expect(keys(listFilters.payments({}))).toEqual(['sort', 'kind', 'days', 'dateOf', 'amount']);
  expect(keys(listFilters.payments({ people: [{ value: 'a', label: 'A' }] }, true))).toEqual(['sort', 'kind', 'by', 'method', 'days', 'dateOf', 'amount']);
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

test('chosen dates: both, one side only, and a half-typed date is not sent', () => {
  const defs = listFilters.paidOrders();
  expect(filterQuery(defs, { days: 'custom', daysFrom: '2026-12-01', daysTo: '2026-12-15' }, '', TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-15' });
  expect(filterQuery(defs, { days: 'custom', daysFrom: '2026-12-01' }, '', TODAY)).toEqual({ from: '2026-12-01' });
  expect(filterQuery(defs, { days: 'custom', daysFrom: '2026-12' }, '', TODAY)).toEqual({});
  // Dates left over from an earlier pick are not sent once another day is picked.
  expect(filterQuery(defs, { days: 'today', daysFrom: '2026-12-01' }, '', TODAY)).toEqual({ from: TODAY, to: TODAY });
  // A list that does not offer "Choose dates" never sends them.
  expect(filterQuery(listFilters.quotations(), { days: 'custom', daysFrom: '2026-12-01' }, '', TODAY)).toEqual({});
});

test('amounts: digits only, and only while the amount filter is on', () => {
  const defs = listFilters.paidOrders();
  expect(filterQuery(defs, { amount: 'range', min: '1000', max: '2500.50' }, '', TODAY)).toEqual({ min: '1000', max: '2500.50' });
  expect(filterQuery(defs, { amount: 'range', min: '1,000', max: '-5' }, '', TODAY)).toEqual({});
  expect(filterQuery(defs, { min: '1000' }, '', TODAY)).toEqual({});
  expect(filterQuery(listFilters.salesOrders(), { amount: 'range', min: '1000' }, '', TODAY)).toEqual({});
});

test('a range that cannot match says so', () => {
  const [dates] = listFilters.paidOrders().filter((d) => d.custom);
  const [amount] = listFilters.paidOrders().filter((d) => d.amount);
  expect(rangeProblem(dates, { days: 'custom', daysFrom: '2026-12-09', daysTo: '2026-12-01' })).toMatch(/after the last day/);
  expect(rangeProblem(dates, { days: 'custom', daysFrom: '2026-12-01' })).toBe('');
  expect(rangeProblem(amount, { amount: 'range', min: '900', max: '100' })).toMatch(/higher/);
  expect(rangeProblem(amount, { amount: 'range', min: 'abc' })).toMatch(/digits/);
  expect(rangeProblem(amount, { min: 'abc' })).toBe('');
});

test('the payment filter is offered only to those who follow pay-later orders', () => {
  const keys = (d: { key: string }[]) => d.map((x) => x.key);
  expect(keys(listFilters.paidOrders())).not.toContain('payment');
  expect(filterQuery(listFilters.paidOrders(true), { payment: 'pay_later' }, '', TODAY)).toEqual({ payment: 'pay_later' });
  expect(orderListPath('processing', { filters: { payment: 'all' } })).toBe('/staff/orders/paid?payment=all&stage=processing');
});

test('payments: "Paid on" goes only with dates; the Paid tab starts on the latest payment', () => {
  const defs = listFilters.payments({ teams: [{ value: 'hr', label: 'HR' }] }, true, true);
  expect(filterQuery(defs, { dateOf: 'paid', team: 'hr' }, '', TODAY)).toEqual({ team: 'hr' });
  expect(filterQuery(defs, { dateOf: 'paid', days: 'today' }, '', TODAY)).toEqual({ from: TODAY, to: TODAY, dateOf: 'paid' });
  expect(defs[0].allLabel).toBe('Latest payment first');
  expect(filterQuery(defs, { sort: 'newest' }, '', TODAY)).toEqual({ sort: 'newest' });
  expect(filterQuery(listFilters.payments(), { sort: 'newest' }, '', TODAY)).toEqual({});
});

test('the count line prints the server figures and never mixes unpaid money into the total', () => {
  const orders = ['order', 'orders'] as const;
  expect(resultText(undefined, orders)).toBe('');
  expect(resultText({ count: 1, total: 18400 }, orders)).toBe('1 order found · total ₹18,400');
  expect(resultText({ count: 0, total: 0 }, orders)).toBe('0 orders found');
  expect(resultText({ count: 5000, capped: true, total: 5 }, orders)).toBe('5,000+ orders found. Narrow the dates or filters to see the total.');
  const mixed = { count: 3, total: 900, notPaid: { count: 1, total: 250 } };
  expect(resultText(mixed, orders)).toBe('3 orders found · paid orders ₹900 · not paid yet ₹250');
  expect(resultText(mixed, orders, { owedOnly: true })).toBe('3 orders found · not paid yet ₹250');
  expect(resultText({ count: 2, total: 9 }, ['return', 'returns'], { money: false })).toBe('2 returns found');
  expect(loadedCount(undefined, false)).toBeNull();
  expect(resultText(loadedCount([{ orders: [1, 2] }, { orders: [3] }], true), orders, { money: false })).toBe('3+ orders found');
  expect(foreignText({ pending: 1, foreign: [{ currency: 'USD', amount: 1200 }] })).toMatch(/^\+ USD 1,200 not in the ₹ total/);
  expect(foreignText({ pending: 0 })).toBe('');
});

test('teams can be filtered by only when the server named people', async () => {
  const ask = (people: unknown[]) => createFilterChoices({ get: async () => ({ people, categories: [] }) } as unknown as Http)('payments');
  expect((await ask([])).teams).toEqual([]);
  const all = await ask([{ id: 'a', name: 'Asha', team: 'sales' }]);
  expect(all.people).toEqual([{ value: 'a', label: 'Asha (GTM)' }]);
  expect(all.teams?.length).toBe(7);
});

test('pin and unpin: the panel\'s own calls, and a sixth pin is refused in the server\'s words', async () => {
  const calls: string[] = [];
  const api = createOrdersApi({ post: async (p: string) => { calls.push(`POST ${p}`); }, del: async (p: string) => { calls.push(`DELETE ${p}`); } } as unknown as Http);
  await api.setPinned('o 1', true);
  await api.setPinned('o 1', false);
  expect(calls).toEqual(['POST /staff/orders/o%201/pin', 'DELETE /staff/orders/o%201/pin']);
  const full = createOrdersApi({ post: async () => { throw new ApiError('You can pin up to 5 orders. Unpin one first.', 409); } } as unknown as Http);
  await expect(full.setPinned('o1', true)).rejects.toThrow('You can pin up to 5 orders');
});

test('rows say B2B or B2C, and an unpaid pay-later order says so', () => {
  expect(buyerTag({ salesType: { type: 'b2b', label: 'B2B' }, buyerType: 'b2c' })).toBe('B2B');
  expect(buyerTag({ salesType: null, buyerType: 'b2c' })).toBe('B2C');
  expect(buyerTag({})).toBe('');
  expect(paymentChip({ paymentStatus: 'pending', payLater: { due: true } }).label).toBe('Pay later · not paid');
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
