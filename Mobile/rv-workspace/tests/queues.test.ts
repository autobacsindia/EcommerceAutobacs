import { createQueuesApi, lineActionRequest, queuePaths } from '../src/api/queues';

jest.mock('../src/api', () => ({}));
jest.mock('../src/ui', () => ({}));
jest.mock('@tanstack/react-query', () => ({}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { appActions } = require('../src/orders/LineActions') as typeof import('../src/orders/LineActions');

describe('team queue paths (the panel’s own endpoints)', () => {
  test('work queues: queue, search, cursor', () => {
    expect(queuePaths.work('procurement')).toBe('/staff/work?queue=procurement');
    expect(queuePaths.work('deliveries', { q: '  AB-1 ', cursor: 'c' })).toBe('/staff/work?queue=deliveries&q=AB-1&cursor=c');
  });
  test('returns, extra charges, pay later', () => {
    expect(queuePaths.returns('refund')).toBe('/staff/returns?queue=refund');
    expect(queuePaths.extras('awaiting_accounts', 'x')).toBe('/staff/extra-charges?tab=awaiting_accounts&cursor=x');
    expect(queuePaths.payLater('due')).toBe('/staff/pay-later?view=due');
  });
  test('suppliers and enquiries page with "after", not "cursor"', () => {
    expect(queuePaths.suppliers({ after: 'a1' })).toBe('/suppliers?status=active&after=a1');
    expect(queuePaths.enquiries('open', 'a2')).toBe('/supplier-enquiries?status=open&after=a2');
  });
  test('website errors', () => {
    expect(queuePaths.siteErrors('open')).toBe('/client-errors?status=open');
  });
});

describe('order line buttons = RV web’s, minus what stays on the web', () => {
  test('each button posts what the panel posts', () => {
    expect(lineActionRequest('o1', 'i1', 'in_stock')).toEqual({ path: '/staff/work/orders/o1/lines/i1/stock', body: { stock: 'in_stock' } });
    expect(lineActionRequest('o1', 'i1', 'out_of_stock').body).toEqual({ stock: 'out_of_stock' });
    expect(lineActionRequest('o1', 'i1', 'refund')).toEqual({ path: '/staff/work/orders/o1/lines/i1/decision', body: { decision: 'refund' } });
    expect(lineActionRequest('o1', 'i1', 'stock_undo')).toEqual({ path: '/staff/work/orders/o1/lines/i1/undo-stock', body: {} });
    expect(lineActionRequest('o1', 'i1', 'decision_undo').path).toBe('/staff/work/orders/o1/lines/i1/undo-decision');
  });

  test('only buttons the server lists show; refund approval, shipping, supplier payment never do', () => {
    expect(appActions(['ship', 'in_stock', 'approve', 'reject', 'payment_initiated', 'supplier_parts', 'out_of_stock'])).toEqual(['in_stock', 'out_of_stock']);
    expect(appActions(undefined)).toEqual([]);
    expect(appActions(['wait', 'refund'])).toEqual(['wait', 'refund']);
  });

  test('extra charge decision: note only when given; site error status', async () => {
    const post = jest.fn().mockResolvedValue({});
    const patch = jest.fn().mockResolvedValue({});
    const api = createQueuesApi({ post, patch } as never);
    await api.decideExtra('x1', 'approve', '  ');
    await api.decideExtra('x1', 'reject', ' wrong amount ');
    await api.setSiteError('e1', 'resolved', ' fixed in #700 ');
    expect(post).toHaveBeenNthCalledWith(1, '/staff/extra-charges/x1/approve', {});
    expect(post).toHaveBeenNthCalledWith(2, '/staff/extra-charges/x1/reject', { note: 'wrong amount' });
    expect(patch).toHaveBeenCalledWith('/client-errors/e1/status', { status: 'resolved', note: 'fixed in #700' });
  });
});
