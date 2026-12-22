import { leadListPath } from '../src/api/leads';
import { orderListPath } from '../src/api/orders';
import { salesPaths } from '../src/api/sales';
import { paths } from '../src/api/work';
import { runGroup, searchGroups, searchPlaceholder, type SearchApis, type SearchGroupId } from '../src/lib/globalSearch';
import { accessFor } from '../src/lib/roles';

type Me = Parameters<typeof accessFor>[0];
const staff = (team: string, o: object = {}) => ({ role: 'staff', staff: { team, isHead: false, canSell: false, ...o } }) as unknown as Me;
const groupsOf = (me: Me, flags?: Record<string, boolean>) => searchGroups(accessFor(me), flags);
const ids = (me: Me, flags?: Record<string, boolean>) => groupsOf(me, flags).map((g) => g.id);

const order = (id: string) => ({ id, orderNumber: `ORD-${id}`, status: 'processing', totalAmount: 100, customer: { name: 'Anu' }, shippingAddress: null });
function apis(over: Partial<Record<string, jest.Mock>> = {}) {
  const m = {
    list: jest.fn(async (list: string) => ({ orders: [order(list === 'on_hold' ? '9' : '1')], nextCursor: null })),
    websiteList: jest.fn(async () => ({ leads: [{ id: 'w', name: 'Web', detail: {} }], nextCursor: 'c' })),
    metaList: jest.fn(async () => ({ leads: [{ id: 'm', name: 'Meta', product: 'Mats' }], nextCursor: null })),
    customers: jest.fn(async () => ({ customers: [{ id: 'c', name: 'Anu', phone: '+919999900000', accountType: 'individual' }], nextCursor: null })),
    myTasks: jest.fn(async () => ({ tasks: [{ id: 't', title: 'Call', code: 'T-1', statusLabel: 'To do', dueOn: null }], nextCursor: null })),
    quotations: jest.fn(async () => ({ quotations: [{ id: 'q', number: 'Q-1', customer: { name: 'Anu' }, totalAmount: 5, status: 'open' }], nextCursor: null })),
    siteOrders: jest.fn(async () => ({ orders: [{ _id: 's', orderNumber: 'ORD-7', totalAmount: 5, status: 'delivered' }], page: 1, pages: 3, total: 50 })),
    ...over,
  };
  const api = { orders: { list: m.list }, leads: m, sales: m, tasks: m, work: m, marketing: { orders: m.siteOrders } } as unknown as SearchApis;
  return { m, api };
}
const run = (me: Me, id: SearchGroupId, api: SearchApis, flags?: Record<string, boolean>) =>
  runGroup(groupsOf(me, flags).find((g) => g.id === id)!, api, 'anu');

const seller = staff('sales', { canSell: true });
const head = staff('sales', { canSell: true, isHead: true });

describe('which groups a person sees', () => {
  test('by role', () => {
    expect(ids(seller)).toEqual(['orders', 'leads', 'tasks', 'quotations']);
    expect(ids(staff('accounts'))).toEqual(['orders', 'customers', 'tasks']);
    expect(ids(staff('procurement'))).toEqual(['orders', 'tasks']);
    expect(ids(staff('marketing'))).toEqual(['orders', 'tasks']);
    expect(ids(staff('developer'))).toEqual(['tasks']);
    expect(ids({ role: 'admin' } as unknown as Me)).toEqual(['orders', 'leads', 'customers', 'tasks', 'quotations']);
    expect(ids(null)).toEqual([]);
  });
  test('switched-off features drop out', async () => {
    expect(ids(seller, { leads: false, tasks: false })).toEqual(['orders', 'quotations']);
    const { m, api } = apis();
    await run(seller, 'leads', api, { 'meta-leads': false });
    expect(m.websiteList).toHaveBeenCalled();
    expect(m.metaList).not.toHaveBeenCalled();
  });
  test('the box says what it covers', () => {
    expect(searchPlaceholder(groupsOf(staff('accounts')))).toBe('Search orders, customers and tasks');
    expect(searchPlaceholder(groupsOf(staff('developer')))).toBe('Search tasks');
  });
});

describe('what each group asks', () => {
  test('a seller asks only the seller lists, and opens the seller page', async () => {
    const { m, api } = apis();
    const r = await run(seller, 'orders', api);
    expect(m.list.mock.calls.map((c) => c[0])).toEqual(['mine', 'on_hold']);
    expect(r.hits.map((h) => h.href)).toEqual([
      { pathname: '/orders/[id]', params: { id: '1', list: 'mine' } }, { pathname: '/orders/[id]', params: { id: '9', list: 'mine' } },
    ]);
  });
  test('an order in two of the head’s lists shows once, as the work view', async () => {
    const r = await run(head, 'orders', apis().api);
    expect(r.hits.map((h) => h.key)).toEqual(['1', '9']);
    expect(r.hits[0].href).toMatchObject({ params: { list: 'processing' } });
  });
  test('marketing looks at orders in its own read-only list', async () => {
    const { m, api } = apis();
    const r = await run(staff('marketing'), 'orders', api);
    expect(m.list).not.toHaveBeenCalled();
    expect(r).toMatchObject({ more: true, hits: [{ href: { pathname: '/marketing/orders', params: { q: 'ORD-7' } } }] });
  });
  test('the paths: every stage / status, one bounded page', () => {
    expect(orderListPath('processing', { q: 'anu', anyStage: true })).toBe('/staff/orders/paid?q=anu');
    expect(orderListPath('processing', { q: 'anu' })).toBe('/staff/orders/paid?stage=processing&q=anu');
    expect(leadListPath('website', { view: 'all', status: 'all', q: 'anu' })).toBe('/staff/leads?view=all&status=all&q=anu');
    expect(leadListPath('website', { view: 'all' })).toBe('/staff/leads?view=all&status=open');
    expect(paths.quotations({ q: 'anu' })).toBe('/staff/sales/quotations?q=anu');
    expect(salesPaths.customers({ filter: 'all', q: 'anu', limit: 10 })).toBe('/staff/customers?filter=all&q=anu&limit=10');
  });
});

describe('failures stay inside their group', () => {
  const down = () => jest.fn(async () => { throw new Error('offline'); });
  test('one list down: the other’s results, marked partial', async () => {
    const r = await run(seller, 'leads', apis({ metaList: down() }).api);
    expect(r).toMatchObject({ partial: true, more: true });
    expect(r.hits.map((h) => h.key)).toEqual(['lead:w']);
  });
  test('all down: the group fails, others still answer, and a retry works', async () => {
    const { m, api } = apis({ quotations: down() });
    await expect(run(seller, 'quotations', api)).rejects.toThrow('offline');
    await expect(run(seller, 'tasks', api)).resolves.toMatchObject({ partial: false, hits: [{ key: 't' }] });
    m.quotations.mockResolvedValueOnce({ quotations: [], nextCursor: null });
    await expect(run(seller, 'quotations', api)).resolves.toEqual({ hits: [], more: false, partial: false });
  });
});
