import type { Http } from '../src/api/http';
import { marketingPaths } from '../src/api/marketing';
import { createSiteOrdersApi } from '../src/api/siteOrders';
import { filterQuery, listFilters } from '../src/lib/listFilters';
import { exportProblem, quickRange } from '../src/lib/ordersExport';
import { refundBadge } from '../src/lib/refundBadge';

const TODAY = '2026-12-29';

test('the filters reach the server under its own names', () => {
  const defs = listFilters.siteOrders([{ value: 's1', label: 'Anoop' }]);
  const f = filterQuery(defs, {
    sort: 'amount_asc', paymentStatus: 'failed,cancelled,expired', seller: 's1', amount: 'range', min: '1000', max: '5000', days: 'custom', daysFrom: '2026-12-01', daysTo: '2026-12-05',
  }, '', TODAY);
  expect(marketingPaths.orders(2, '', f)).toBe('/orders/admin/all?page=2&limit=20&sortBy=totalAmount&sortOrder=asc&paymentStatus=failed%2Ccancelled%2Cexpired&seller=s1&startDate=2026-12-01&endDate=2026-12-05&minAmount=1000&maxAmount=5000');
  expect(marketingPaths.orders(1, '', { sort: 'oldest' })).toContain('sortBy=listDate&sortOrder=asc');
  expect(marketingPaths.orders(1, '', { min: '5' })).not.toContain('maxAmount');
});

test('refund mark: whole-order refunds', () => {
  const o = (paymentStatus: string, status?: string, order = 'cancelled') => refundBadge({ status: order, paymentStatus, refundDetails: status ? { status } : null })?.label ?? null;
  expect([o('refunded'), o('paid', 'completed'), o('paid', 'processing'), o('paid', 'failed'), o('paid')]).toEqual(['Refunded', 'Refunded', 'Refunding', 'Refund failed', 'Refund due']);
  expect([o('pending'), o('paid', undefined, 'processing')]).toEqual([null, null]);
});

test('refund mark: item by item, the worst one shows, and unrecorded units still owe', () => {
  const o = (statuses: string[], live = 0) => refundBadge({
    status: 'cancelled', paymentStatus: 'paid', items: [{ _id: 'i', quantity: statuses.length + live }],
    cancellations: statuses.map((status) => ({ lines: [{ itemId: 'i', quantity: 1 }], refund: { status } })),
  })?.label ?? null;
  expect([o(['completed', 'failed']), o(['completed', 'pending']), o(['completed', 'processing']), o(['completed']), o(['not_applicable']), o(['completed'], 1)])
    .toEqual(['Refund failed', 'Refund due', 'Refunding', 'Refunded', null, 'Refund due']);
});

test('export dates: India days, a year at most', () => {
  expect(quickRange('last7', TODAY)).toEqual({ from: '2026-12-23', to: TODAY });
  expect(quickRange('last30', TODAY)).toEqual({ from: '2026-11-30', to: TODAY });
  expect(quickRange('thisMonth', TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
  expect(quickRange('lastMonth', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(exportProblem({ from: '', to: TODAY })).toBe('Choose a From and a To date.');
  expect(exportProblem({ from: TODAY, to: '2026-12-01' })).toBe('The From date is after the To date.');
  expect(exportProblem({ from: '2025-12-28', to: TODAY })).toBe('That is 367 days. Export at most 366 days at a time.');
  expect(exportProblem({ from: '2025-12-29', to: TODAY })).toBeNull();
});

test('export: signed download, and a refusal in plain words without the address', async () => {
  const http = { authHeader: async () => ({ Authorization: 'Bearer t' }) } as unknown as Http;
  const download = jest.fn(async () => 'file://x.xlsx');
  const range = { from: '2026-12-01', to: '2026-12-02' };
  await expect(createSiteOrdersApi({ http, baseUrl: 'https://api.test/api/v1', download }).exportFile(range, 'csv')).resolves.toBe('file://x.xlsx');
  expect(download).toHaveBeenCalledWith('https://api.test/api/v1/staff/orders/export?from=2026-12-01&to=2026-12-02&format=csv', { Authorization: 'Bearer t' }, 'autobacs-orders-2026-12-01-to-2026-12-02.csv');
  const fails = (message: string) => createSiteOrdersApi({ http, baseUrl: 'https://api.test', download: async () => { throw new Error(message); } }).exportFile(range, 'xlsx');
  await expect(fails('Unable to download a file: response has status: 404')).rejects.toThrow('No orders between Tue 1 Dec and Wed 2 Dec. Try a wider range.');
  await expect(fails('server returned HTTP 429')).rejects.toThrow('Too many exports');
  await expect(fails('failed https://api.test/secret')).rejects.toThrow('Could not prepare the export. Check your connection and try again.');
});
