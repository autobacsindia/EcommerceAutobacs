/**
 * Supplier credit linked to an order and products, and every payment / "waiting"
 * message opening the exact record it is about (owner, 2026-12-02):
 *   "when we click the payment under any order … it should redirect to that payment page"
 *   "when it is showing some payments are pending … redirect to its original location"
 * The server decides what may be linked and who sees it; these check the screens send
 * ids (never typed ids), list what the server returns a page at a time, and that each
 * link points at the right place for the person looking.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AuthContext from '@/context/AuthContext';
import { addressBar } from '@/test-utils/addressBarMock';
import { creditQueueHref, entityHref, type Viewer } from '@/lib/entityLinks';
import { SupplierCreditPanel, EntryRow, ClaimProgress } from './SupplierCredit';
import { LinkedSupplierCredit } from './CreditLinks';
import PaymentRequestList from './PaymentRequestList';
import { paymentHref } from '@/components/tasks/ProjectMoney';
import type { CreditEntry } from './credit';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: jest.fn(), put: jest.fn() },
}));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) },
}));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));
// The payment's own detail is tested elsewhere: here only WHICH payment opens matters.
jest.mock('./PaymentRequestDetail', () => ({
  __esModule: true,
  default: ({ id, onClose }: { id: string; onClose: () => void }) => (
    <div role="dialog" aria-label="Payment detail">Payment {id}<button type="button" onClick={onClose}>Close</button></div>
  ),
}));

type U = { _id: string; role: string; staff?: { team: string; active: boolean } };
const ADMIN: U = { _id: 'u0', role: 'admin' };
const team = (t: string): U => ({ _id: `u-${t}`, role: 'staff', staff: { team: t, active: true } });
const wrap = (ui: React.ReactElement, user: U | null = ADMIN) => render(
  <AuthContext.Provider value={{ user } as never}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
  </AuthContext.Provider>,
);

const entry = (over: Partial<CreditEntry> = {}): CreditEntry => ({
  id: 'e1', kind: 'credit_given', kindLabel: 'Credit given to us', status: 'approved', statusLabel: 'Approved',
  supplier: { id: 's1', name: 'G S Enterprises' }, currency: 'INR', amount: 5000, signedAmount: 5000, amountText: '₹5,000',
  order: null, paymentRequest: null, link: null, date: '2026-12-01', reference: 'CN-112', note: 'Credit note', createdByName: 'Priya',
  createdAt: '2026-12-01T05:00:00Z', decidedByName: 'Anu', decidedAt: '2026-12-01T06:00:00Z', decisionNote: '', history: [],
  rev: 0, correctionOf: null, correctedAmount: null, correctedAmountText: '', correctionPending: false, edits: [],
  can: { approve: false, decline: false, cancel: false, edit: false }, ...over,
});
const LINKED = entry({
  link: {
    paymentRequest: { id: 'r88', number: 'PR-0088' },
    order: { id: 'o1', number: '#DD97FE16' },
    products: [{ id: 'p1', name: 'Floor mat set', sku: 'FM1' }, { id: 'p2', name: 'Lift kit', sku: '' }],
  },
});

let fetchMock: jest.Mock;
beforeEach(() => {
  get.mockReset();
  addressBar.reset('/team/payments');
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ entry: LINKED }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('where a payment / product / the credit queue opens, per role', () => {
  const admin: Viewer = { role: 'admin' };
  const staff = (t: string): Viewer => ({ role: 'staff', team: t as never, isHead: false, canSell: false });

  it('a payment opens itself on the Payments page, for the admin and every team', () => {
    expect(entityHref('payment', { id: 'r88' }, admin)).toBe('/admin/payments?view=all&status=all&open=r88');
    for (const t of ['accounts', 'procurement', 'operations', 'sales', 'marketing']) {
      expect(entityHref('payment', { id: 'r88' }, staff(t))).toBe('/team/payments?status=all&open=r88');
    }
    // No id (only a number): nothing to open — plain text, never a broken link.
    expect(entityHref('payment', { query: 'PR-0088' }, admin)).toBeNull();
    expect(entityHref('payment', { id: 'r88' }, null)).toBeNull();
    // The project / task money rows keep the search and open the payment too.
    expect(paymentHref({ id: 'r88', number: 'PR-0088' }, false)).toBe('/team/payments?status=all&q=PR-0088&open=r88');
  });

  it('a product opens its edit page for the admin only; the credit queue for procurement / accounts / admin', () => {
    expect(entityHref('product', { id: 'p1' }, admin)).toBe('/admin/products/edit/p1');
    expect(entityHref('product', { id: 'p1' }, staff('procurement'))).toBeNull();
    expect(creditQueueHref(admin)).toBe('/admin/payments?view=credit');
    expect(creditQueueHref(staff('accounts'))).toBe('/team/payments?tab=credit');
    expect(creditQueueHref(staff('procurement'))).toBe('/team/payments?tab=credit');
    expect(creditQueueHref(staff('operations'))).toBeNull();
    expect(creditQueueHref(null)).toBeNull();
  });
});

describe('adding supplier credit about an order and products', () => {
  const page = { supplier: { id: 's1', name: 'G S Enterprises' }, balances: [], entries: [], nextAfter: null, can: { propose: true, writeOff: false } };

  it('the order and products are picked from searches and sent as ids (products as a JSON list)', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('/suppliers/s1/credit')) return page;
      if (url.startsWith('/payment-requests/order-lookup')) return { orders: [{ id: 'o1', number: '#DD97FE16', customer: 'Ravi', total: 52000, createdAt: '2026-11-30T05:00:00Z' }] };
      if (url.startsWith('/suppliers/credit/products')) {
        return { products: [{ id: 'p1', name: 'Floor mat set', sku: 'FM1', image: '' }, { id: 'p2', name: 'Floor mat (rear)', sku: 'FM2', image: '' }] };
      }
      throw new Error(`unexpected ${url}`);
    });
    wrap(<SupplierCreditPanel supplierId="s1" />, team('procurement'));
    fireEvent.click(await screen.findByRole('button', { name: 'Add credit entry' }));
    const form = screen.getByRole('form', { name: 'Add credit entry' });
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '5000' } });
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Credit note CN-112' } });

    fireEvent.change(within(form).getByLabelText('Order (optional)'), { target: { value: 'DD97' } });
    fireEvent.click(await within(form).findByRole('option', { name: /#DD97FE16/ }));
    fireEvent.change(within(form).getByLabelText('Products (optional)'), { target: { value: 'floor mat' } });
    fireEvent.click(await within(form).findByRole('option', { name: /Floor mat set/ }));
    // A picked product leaves the results; the next search adds a second.
    fireEvent.change(within(form).getByLabelText('Products (optional)'), { target: { value: 'floor' } });
    const list = await within(form).findByRole('listbox', { name: 'Matching products' });
    await waitFor(() => expect(within(list).queryByRole('option', { name: /Floor mat set/ })).toBeNull());
    fireEvent.click(within(list).getByRole('option', { name: /Floor mat \(rear\)/ }));
    const picked = within(form).getByRole('list', { name: 'Products picked' });
    expect(picked).toHaveTextContent('Floor mat set');
    expect(picked).toHaveTextContent('Floor mat (rear)');
    fireEvent.click(within(picked).getByRole('button', { name: 'Remove Floor mat (rear)' }));
    expect(picked).not.toHaveTextContent('Floor mat (rear)');

    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get('orderId')).toBe('o1');
    expect(body.get('productIds')).toBe('["p1"]');
  });

  it('nothing picked: neither field is sent', async () => {
    get.mockResolvedValue(page);
    wrap(<SupplierCreditPanel supplierId="s1" />, team('procurement'));
    fireEvent.click(await screen.findByRole('button', { name: 'Add credit entry' }));
    const form = screen.getByRole('form', { name: 'Add credit entry' });
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '5000' } });
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Credit note' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get('orderId')).toBeNull();
    expect(body.get('productIds')).toBeNull();
  });
});

describe('a credit row links to its payment, order and products', () => {
  it('admin: each one opens its own page', () => {
    wrap(<ul><EntryRow e={LINKED} /></ul>);
    expect(screen.getByRole('link', { name: 'PR-0088' })).toHaveAttribute('href', '/admin/payments?view=all&status=all&open=r88');
    expect(screen.getByRole('link', { name: '#DD97FE16' })).toHaveAttribute('href', '/admin/orders/o1');
    expect(screen.getByRole('link', { name: 'Floor mat set' })).toHaveAttribute('href', '/admin/products/edit/p1');
    expect(screen.getByRole('link', { name: 'Lift kit' })).toHaveAttribute('href', '/admin/products/edit/p2');
  });

  it('procurement: payment and order open; a product (no team page) is plain text', () => {
    wrap(<ul><EntryRow e={LINKED} /></ul>, team('procurement'));
    expect(screen.getByRole('link', { name: 'PR-0088' })).toHaveAttribute('href', '/team/payments?status=all&open=r88');
    expect(screen.getByRole('link', { name: '#DD97FE16' })).toHaveAttribute('href', '/team/orders/o1');
    expect(screen.queryByRole('link', { name: 'Floor mat set' })).toBeNull();
    expect(screen.getByText('Floor mat set')).toBeInTheDocument();
  });

  it('a refund on a payment links the payment it refunds; a waiting correction opens the credit queue', () => {
    wrap(<ul><EntryRow e={entry({ kind: 'repaid', paymentRequest: { id: 'r7', number: 'PR-0007' }, correctionPending: true })} /></ul>, team('accounts'));
    expect(screen.getByRole('link', { name: 'PR-0007' })).toHaveAttribute('href', '/team/payments?status=all&open=r7');
    expect(screen.getByRole('link', { name: 'A correction is waiting for accounts' })).toHaveAttribute('href', '/team/payments?tab=credit');
  });

  it('"Supplier must refund … waiting for accounts" opens the credit queue (plain for operations)', () => {
    const claim = { id: 'c1', status: 'pending', amount: 2065, currency: 'INR', refunds: [], left: 2065 } as never;
    const { unmount } = wrap(<ClaimProgress requestId="r1" claim={claim} />, team('procurement'));
    expect(screen.getByRole('link', { name: 'waiting for accounts' })).toHaveAttribute('href', '/team/payments?tab=credit');
    unmount();
    wrap(<ClaimProgress requestId="r1" claim={claim} />, team('operations'));
    expect(screen.queryByRole('link', { name: 'waiting for accounts' })).toBeNull();
  });
});

describe('the supplier credit on an order / product page', () => {
  it('lists the order\'s credit a page at a time ("Show older" sends the cursor)', async () => {
    get.mockImplementation(async (url: string) => (url.includes('after=')
      ? { entries: [entry({ id: 'e2', amountText: '₹700' })], nextAfter: null }
      : { entries: [LINKED], nextAfter: 'CUR1' }));
    wrap(<LinkedSupplierCredit orderId="o1" />, team('accounts'));
    const box = await screen.findByRole('region', { name: 'Supplier credit' });
    expect(get).toHaveBeenCalledWith('/suppliers/credit/by-order/o1');
    expect(box).toHaveTextContent('G S Enterprises · Credit given to us');
    fireEvent.click(within(box).getByRole('button', { name: 'Show older' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/suppliers/credit/by-order/o1?after=CUR1'));
    expect(await within(box).findByLabelText('Credit given to us ₹700')).toBeInTheDocument();
    expect(within(box).queryByRole('button', { name: 'Show older' })).toBeNull();
  });

  it('a product page asks for that product\'s credit', async () => {
    get.mockResolvedValue({ entries: [LINKED], nextAfter: null });
    wrap(<LinkedSupplierCredit productId="p1" />);
    expect(await screen.findByRole('region', { name: 'Supplier credit' })).toHaveTextContent('names this product');
    expect(get).toHaveBeenCalledWith('/suppliers/credit/by-product/p1');
  });

  it('nothing at all when there is none, or for a team that does not see supplier credit (no request)', async () => {
    get.mockResolvedValue({ entries: [], nextAfter: null });
    const { container, unmount } = wrap(<LinkedSupplierCredit orderId="o1" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    unmount();
    get.mockClear();
    const ops = wrap(<LinkedSupplierCredit orderId="o1" />, team('operations'));
    expect(ops.container).toBeEmptyDOMElement();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('the Payments list opens the payment named in the address', () => {
  const FILTERS = [{ value: 'all', label: 'All' }];
  beforeEach(() => {
    get.mockImplementation(async (url: string) => (url.startsWith('/payment-requests/filter-options') || url.includes('filter')
      ? { options: { categories: [], people: [] } }
      : { requests: [], nextAfter: null, summary: { count: 0, capped: false } }));
  });

  it('a link with ?open=<id> opens that payment; closing it leaves the list', async () => {
    addressBar.reset('/team/payments', 'status=all&open=r88');
    wrap(<PaymentRequestList filters={FILTERS} initial="all" />, team('procurement'));
    expect(await screen.findByRole('dialog', { name: 'Payment detail' })).toHaveTextContent('Payment r88');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(addressBar.search).toBe('status=all');
  });

  it('without it, nothing opens', async () => {
    addressBar.reset('/team/payments', 'status=all');
    wrap(<PaymentRequestList filters={FILTERS} initial="all" />, team('procurement'));
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
