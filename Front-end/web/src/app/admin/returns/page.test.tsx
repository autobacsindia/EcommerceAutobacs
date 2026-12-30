import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminReturnsPage from './page';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { addressBar } from '@/test-utils/addressBarMock';

const mockTold = jest.fn();
jest.mock('@/components/ui/ActionMessage', () => ({ ...jest.requireActual('@/components/ui/ActionMessage'), showActionMessage: (m: unknown) => mockTold(m) }));
beforeEach(() => mockTold.mockReset());
jest.mock('@/lib/api');
// How the refund is paid (bank transfer sent to the admin, or Razorpay) has its own tests
// (AdminReturnPayout.test.tsx); here the admin's own form is what is under test.
jest.mock('@/components/staff/returns/AdminReturnPayout', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);

// Generic lucide-react mock — every icon renders a stub span, so the test never
// needs updating when the page's icon set changes.
jest.mock('lucide-react', () => new Proxy({}, {
  get: (_t, name) => () => <span data-testid={`icon-${String(name)}`} />,
}));

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const mockApi = apiClient as jest.Mocked<typeof apiClient>;

/** A server refund preview: the figure on the button always comes from here. */
const previewOf = (overrides: Record<string, unknown> = {}) => ({
  productValue: 1000, listValue: 1000, discountShare: 0, couponCode: null,
  orderTotal: 1500, alreadyRefunded: 0, maxRefundable: 1500, suggestedRestocking: 0,
  shippingDeductionDefault: 0, paidBy: null, fullRefundOnly: false, note: '',
  breakdown: { goodsGross: 1000, goodsNet: 1000, discountShare: 0, shippingShare: 0, service: 0, pickupDeduction: 0, restocking: 0, total: 1000 },
  refundNow: 1000,
  hasOurFault: false,
  hasCustomerFault: true,
  serviceLineOptions: [],
  serviceLines: [],
  ...overrides,
});

const listResponse = {
  requests: [
    {
      _id: 'ret000001',
      order: { _id: 'ord1', orderNumber: 'AB-1001' },
      user: { name: 'Asha Rao', email: 'asha@example.com' },
      type: 'return',
      status: 'pending',
      items: [{ product: { name: 'Wiper Blade', images: [] }, quantity: 2, reason: 'manufacturing_defect', unitPrice: 500 }],
      refund: { productValue: 1000 },
      timeline: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
  nextCursor: null,
  sort: 'newest',
  summary: { count: 1, capped: false },
};

describe('AdminReturnsPage (new flow)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    addressBar.reset('/admin/returns');
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve(listResponse as never);
      return Promise.resolve({ request: { ...listResponse.requests[0], problemDescription: 'rattles' } } as never);
    });
  });

  it('renders the returns list with order number, customer and status', async () => {
    render(<AdminReturnsPage />);
    expect(await screen.findByText('#AB-1001')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    // 'PENDING' also appears as a filter <option>; assert the status badge exists too.
    expect(screen.getAllByText('PENDING').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('₹1,000.00')).toBeInTheDocument();
  });

  it('opens the detail modal and loads the request detail endpoint', async () => {
    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith(API_ENDPOINTS.ADMIN_RETURN_DETAIL('ret000001')));
    expect(await screen.findByText('rattles')).toBeInTheDocument();
  });

  it('offers the offline escape hatch, and refuses to fire it without a note', async () => {
    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));
    const button = await screen.findByRole('button', { name: /mark returned \(offline\)/i });
    expect(button).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/what happened/i), { target: { value: 'Returned at the counter' } });
    expect(button).toBeEnabled();

    mockApi.patch.mockResolvedValue({} as never);
    fireEvent.click(button);
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalledWith(
      API_ENDPOINTS.RETURN_OFFLINE_RECEIVED('ret000001'),
      { note: 'Returned at the counter' },
    ));
  });

  it('hides the offline action on a terminal return — it must not be reopened', async () => {
    const refunded = { ...listResponse.requests[0], status: 'refunded', problemDescription: 'rattles' };
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [refunded] } as never);
      return Promise.resolve({ request: refunded } as never);
    });

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));
    await screen.findByText('rattles');
    expect(screen.queryByRole('button', { name: /mark returned \(offline\)/i })).not.toBeInTheDocument();
  });

  it.each([
    ['processing', 'REFUND SENT', 'Refund sent — on its way'],
    ['failed', 'REFUND FAILED', 'Refund failed'],
    ['completed', 'REFUNDED', 'Refunded'],
  ])('a return whose refund is %s reads "%s", not always "Refunded"', async (refundStatus, badge, line) => {
    const sent = {
      ...listResponse.requests[0], status: 'refunded', problemDescription: 'rattles',
      refund: { ...(listResponse.requests[0] as { refund?: object }).refund, status: refundStatus, finalAmount: 900 },
    };
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [sent] } as never);
      return Promise.resolve({ request: sent } as never);
    });

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    expect(screen.getAllByText(badge).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTitle('View'));
    await screen.findByText('rattles');
    expect(screen.getByText(line)).toBeInTheDocument();
    if (refundStatus !== 'completed') expect(screen.queryByText('REFUNDED', { selector: 'span' })).not.toBeInTheDocument();
  });

  it('does not read an offline return as missing its evidence', async () => {
    const offline = { ...listResponse.requests[0], origin: 'admin_offline', problemDescription: 'walk-in' };
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [offline] } as never);
      return Promise.resolve({ request: offline } as never);
    });

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));
    expect(await screen.findByText(/do not apply/i)).toBeInTheDocument();
    expect(screen.queryByText('No video')).not.toBeInTheDocument();
    expect(screen.queryByText('No proof')).not.toBeInTheDocument();
  });

  it('records an offline refund with its reference instead of calling the gateway', async () => {
    const ready = {
      ...listResponse.requests[0],
      status: 'received',
      inspection: { passed: true },
      problemDescription: 'rattles',
    };
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [ready] } as never);
      if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) {
        return Promise.resolve({
          preview: previewOf(),
        } as never);
      }
      return Promise.resolve({ request: ready } as never);
    });
    // Every change of choices re-previews over POST; the refund itself is a POST too.
    mockApi.post.mockImplementation((endpoint: string) => (
      endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')
        ? Promise.resolve({ preview: previewOf() } as never)
        : Promise.resolve({} as never)
    ));

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));

    fireEvent.click(await screen.findByLabelText(/already paid offline/i));
    // The reference is the only evidence an offline payout happened — no reference, no button.
    const submit = screen.getByRole('button', { name: /record ₹1,000.00 refunded/i });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/UTR/i), { target: { value: 'RCPT-8821' } });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(screen.getByRole('group', { name: /confirm refund/i })).toHaveTextContent(/RCPT-8821/);
    fireEvent.click(screen.getByRole('button', { name: /yes, record ₹1,000.00/i }));

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      API_ENDPOINTS.RETURN_REFUND('ret000001'),
      expect.objectContaining({ method: 'offline', offlineMethod: 'cash', reference: 'RCPT-8821' }),
    ));
  });

  it('shows the server breakdown and sends picked installation lines — never a client amount', async () => {
    const ready = {
      ...listResponse.requests[0],
      status: 'received',
      inspection: { passed: true },
      items: [{ product: { _id: 'p1', name: 'Dash cam', images: [] }, quantity: 1, unitPrice: 9000, reason: 'wrong_item', fault: { claimed: 'ours' } }],
    };
    const ourFault = (withFit: boolean) => previewOf({
      productValue: 9000, orderTotal: 10200, maxRefundable: 10200,
      hasOurFault: true, hasCustomerFault: false,
      breakdown: { goodsGross: 9000, goodsNet: 9000, discountShare: 0, shippingShare: 200, service: withFit ? 1000 : 0, pickupDeduction: 0, restocking: 0, total: withFit ? 10200 : 9200 },
      refundNow: withFit ? 10200 : 9200,
      serviceLineOptions: [{ orderItemId: 'fit1', name: 'Installation', quantity: 1, netPaid: 1000, alreadyRefunded: false }],
    });
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [ready] } as never);
      if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) return Promise.resolve({ preview: ourFault(false) } as never);
      return Promise.resolve({ request: ready } as never);
    });
    mockApi.post.mockImplementation((endpoint: string, body?: unknown) => {
      if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) {
        const picked = ((body as { serviceLines?: unknown[] })?.serviceLines || []).length > 0;
        return Promise.resolve({ preview: ourFault(picked) } as never);
      }
      return Promise.resolve({} as never);
    });

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));

    expect(await screen.findByText(/Delivery charge share/i)).toBeInTheDocument();
    expect(screen.getByText('Our fault')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /refund ₹9,200.00/i })).toBeInTheDocument();
    // Our fault: no pickup-cost box at all.
    expect(screen.queryByText(/Pickup cost/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Installation — paid/i));
    const submit = await screen.findByRole('button', { name: /refund ₹10,200.00/i });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    fireEvent.click(screen.getByRole('button', { name: /yes, send ₹10,200.00/i }));

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      API_ENDPOINTS.RETURN_REFUND('ret000001'),
      expect.objectContaining({ serviceLines: [{ orderItemId: 'fit1' }] }),
    ));
    const sent = mockApi.post.mock.calls.find(([e]) => e === API_ENDPOINTS.RETURN_REFUND('ret000001'))![1] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('finalAmount');
    expect(sent).not.toHaveProperty('amount');
  });

  it('sends money only on the second click, once — and a changed amount goes back to step one', async () => {
    const ready = {
      ...listResponse.requests[0],
      status: 'received',
      inspection: { passed: true },
      items: [{ product: { _id: 'p1', name: 'Dash cam', images: [] }, quantity: 1, unitPrice: 9000, reason: 'wrong_item', fault: { claimed: 'ours' } }],
    };
    const ourFault = (withFit: boolean) => previewOf({
      productValue: 9000, orderTotal: 10200, maxRefundable: 10200,
      hasOurFault: true, hasCustomerFault: false,
      breakdown: { goodsGross: 9000, goodsNet: 9000, discountShare: 0, shippingShare: 200, service: withFit ? 1000 : 0, pickupDeduction: 0, restocking: 0, total: withFit ? 10200 : 9200 },
      refundNow: withFit ? 10200 : 9200,
      serviceLineOptions: [{ orderItemId: 'fit1', name: 'Installation', quantity: 1, netPaid: 1000, alreadyRefunded: false }],
    });
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [ready] } as never);
      if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) return Promise.resolve({ preview: ourFault(false) } as never);
      return Promise.resolve({ request: ready } as never);
    });
    // The gateway refuses once, then takes it.
    const refundAnswer = jest.fn()
      .mockRejectedValueOnce(new Error('Not enough balance'))
      .mockResolvedValue({ refund: { status: 'processing', amount: 10200 } });
    window.alert = jest.fn();
    mockApi.post.mockImplementation((endpoint: string, body?: unknown) => {
      if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) {
        const picked = ((body as { serviceLines?: unknown[] })?.serviceLines || []).length > 0;
        return Promise.resolve({ preview: ourFault(picked) } as never);
      }
      return refundAnswer();
    });
    const refundPosts = () => mockApi.post.mock.calls.filter(([e]) => e === API_ENDPOINTS.RETURN_REFUND('ret000001'));

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));

    const first = await screen.findByRole('button', { name: /refund ₹9,200.00/i });
    await waitFor(() => expect(first).toBeEnabled());
    fireEvent.click(first);
    expect(screen.getByRole('group', { name: /confirm refund/i })).toHaveTextContent(/send ₹9,200.00 to the customer's original payment/i);
    expect(refundPosts()).toHaveLength(0);

    // Back: nothing sent, step one again.
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }));
    expect(screen.queryByRole('group', { name: /confirm refund/i })).not.toBeInTheDocument();

    // Confirm ₹9,200, then tick the installation: the amount changes, so the confirm goes.
    fireEvent.click(screen.getByRole('button', { name: /refund ₹9,200.00/i }));
    fireEvent.click(screen.getByLabelText(/Installation — paid/i));
    const second = await screen.findByRole('button', { name: /refund ₹10,200.00/i });
    expect(screen.queryByRole('group', { name: /confirm refund/i })).not.toBeInTheDocument();
    expect(refundPosts()).toHaveLength(0);

    await waitFor(() => expect(second).toBeEnabled());
    fireEvent.click(second);
    fireEvent.click(screen.getByRole('button', { name: /yes, send ₹10,200.00/i }));
    await waitFor(() => expect(refundPosts()).toHaveLength(1));
    // Refused: the error, and no success message.
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Not enough balance'));
    expect(mockTold).not.toHaveBeenCalled();

    const again = await screen.findByRole('button', { name: /refund ₹10,200.00/i });
    await waitFor(() => expect(again).toBeEnabled());
    fireEvent.click(again);
    fireEvent.click(screen.getByRole('button', { name: /yes, send ₹10,200.00/i }));
    await waitFor(() => expect(mockTold).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/^Refund of ₹10,200 sent for return /) })));
    expect(mockTold).toHaveBeenCalledTimes(1);
  });

  it('blocks the refund button and shows the reason when the server refuses the choices', async () => {
    const ready = { ...listResponse.requests[0], status: 'received', inspection: { passed: true } };
    mockApi.get.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ ...listResponse, requests: [ready] } as never);
      if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) return Promise.resolve({ preview: previewOf({ hasCustomerFault: true }) } as never);
      return Promise.resolve({ request: ready } as never);
    });
    mockApi.post.mockImplementation((endpoint: string) => (
      endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')
        ? Promise.reject(new Error('Say what the pickup cost is for (courier and AWB, or the receipt).'))
        : Promise.resolve({} as never)
    ));

    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByTitle('View'));
    fireEvent.change(await screen.findByLabelText(/Pickup cost/i), { target: { value: '300' } });

    expect(await screen.findByText(/Say what the pickup cost is for/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /refund ₹/i })).toBeDisabled();
  });

  it('opens the record-offline-return modal from the header', async () => {
    render(<AdminReturnsPage />);
    await screen.findByText('#AB-1001');
    fireEvent.click(screen.getByRole('button', { name: /record offline return/i }));
    expect(await screen.findByText(/Record an offline return/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Order number, customer name/i)).toBeInTheDocument();
  });

  describe('search, filters, sort and Show more', () => {
    const listCalls = () => mockApi.get.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith(`${API_ENDPOINTS.ADMIN_RETURNS}?`));
    const lastQuery = () => {
      const urls = listCalls();
      return Object.fromEntries(new URLSearchParams(urls[urls.length - 1].split('?')[1]));
    };

    it('says how many; search, each filter and the sort go to the server and into the address', async () => {
      render(<AdminReturnsPage />);
      expect(await screen.findByRole('status')).toHaveTextContent('1 return found');
      expect(lastQuery()).toEqual({ limit: '20' });
      fireEvent.change(screen.getByLabelText('Search returns'), { target: { value: 'asha wiper' } });
      await waitFor(() => expect(lastQuery().q).toBe('asha wiper'));
      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'approved' } });
      fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'transit_damage' } });
      fireEvent.change(screen.getByLabelText('Came from'), { target: { value: 'recorded' } });
      fireEvent.change(screen.getByLabelText('Raised on: from'), { target: { value: '2026-10-01' } });
      fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'oldest' } });
      await waitFor(() => expect(lastQuery()).toEqual({
        q: 'asha wiper', status: 'approved', reason: 'transit_damage', origin: 'recorded', from: '2026-10-01', sort: 'oldest', limit: '20',
      }));
      expect(addressBar.replace).toHaveBeenLastCalledWith(
        '/admin/returns?q=asha+wiper&status=approved&reason=transit_damage&origin=recorded&from=2026-10-01&sort=oldest', { scroll: false },
      );
    });

    it('never filters on the screen: what the server sends is what shows', async () => {
      addressBar.search = 'q=nobody';
      render(<AdminReturnsPage />);
      // The server matched the row (say, by phone); the screen must not hide it.
      expect(await screen.findByText('#AB-1001')).toBeInTheDocument();
    });

    it('a shared link opens filtered; a miss says so; Clear all keeps the sort', async () => {
      addressBar.search = 'status=refunded&q=zzz&sort=oldest';
      mockApi.get.mockResolvedValue({ requests: [], nextCursor: null, sort: 'oldest', summary: { count: 0, capped: false } } as never);
      render(<AdminReturnsPage />);
      expect(await screen.findByText(/No returns match/)).toBeInTheDocument();
      expect(lastQuery()).toEqual({ status: 'refunded', q: 'zzz', sort: 'oldest', limit: '20' });
      fireEvent.click(screen.getByRole('button', { name: /Clear all/ }));
      expect(addressBar.replace).toHaveBeenLastCalledWith('/admin/returns?sort=oldest', { scroll: false });
    });

    it('Show more adds the next page with the same filters, and keeps the count', async () => {
      addressBar.search = 'status=pending';
      const second = { ...listResponse.requests[0], _id: 'ret000002', order: { _id: 'ord2', orderNumber: 'AB-1002' } };
      mockApi.get.mockImplementation((endpoint: string) => Promise.resolve((endpoint.includes('cursor=')
        ? { requests: [second], nextCursor: null, sort: 'newest' }
        : { ...listResponse, nextCursor: 'NEXT', summary: { count: 2, capped: false } }) as never));
      render(<AdminReturnsPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
      expect(await screen.findByText('#AB-1002')).toBeInTheDocument();
      expect(screen.getByText('#AB-1001')).toBeInTheDocument();
      expect(lastQuery()).toEqual({ status: 'pending', limit: '20', cursor: 'NEXT' });
      expect(screen.getByRole('status')).toHaveTextContent('2 returns found');
      expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    });
  });

  describe('offline return — picking order lines', () => {
    // Two variants of ONE product plus a legacy WooCommerce line with no catalogue
    // product at all. Both shapes are live in prod and both break a product-id-keyed list.
    const orderDetail = {
      _id: 'ord1',
      orderNumber: 'AB-1001',
      status: 'delivered',
      paymentStatus: 'paid',
      totalAmount: 1600,
      createdAt: new Date().toISOString(),
      items: [
        { _id: 'line-a', product: { _id: 'prod-1', name: 'Mat (Black)', images: [] }, variantId: 'var-black', quantity: 1, price: 300, name: 'Mat', image: '' },
        { _id: 'line-b', product: { _id: 'prod-1', name: 'Mat (Beige)', images: [] }, variantId: 'var-beige', quantity: 2, price: 400, name: 'Mat', image: '' },
        { _id: 'line-woo', product: null, variantId: null, quantity: 1, price: 500, name: 'Legacy Woo item', image: '' },
      ],
    };

    const openPicker = async () => {
      mockApi.get.mockImplementation((endpoint: string) => {
        if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve(listResponse as never);
        if (endpoint.startsWith(API_ENDPOINTS.ADMIN_ORDERS)) return Promise.resolve({ orders: [orderDetail] } as never);
        if (endpoint === API_ENDPOINTS.ORDER_DETAIL('ord1')) return Promise.resolve({ order: orderDetail } as never);
        return Promise.resolve({ request: listResponse.requests[0] } as never);
      });

      render(<AdminReturnsPage />);
      await screen.findByText('#AB-1001');
      fireEvent.click(screen.getByRole('button', { name: /record offline return/i }));
      fireEvent.change(await screen.findByPlaceholderText(/Order number, customer name/i), { target: { value: 'AB-1001' } });
      fireEvent.click(screen.getByRole('button', { name: /^search$/i }));
      fireEvent.click(await screen.findByText(/₹1,600.00/));
      return screen.findByText('Mat (Beige)');
    };

    it('keeps two variants of one product independently selectable', async () => {
      await openPicker();
      const boxes = screen.getAllByRole('checkbox');
      // 3 line checkboxes + the 2 option checkboxes below the note.
      fireEvent.click(boxes[1]); // Mat (Beige)

      // Selecting the second variant must NOT tick the first — a product-id key did.
      expect(boxes[0]).not.toBeChecked();
      expect(boxes[1]).toBeChecked();
    });

    it('disables a legacy line with no catalogue product and says why', async () => {
      await openPicker();
      expect(screen.getByText(/no catalogue product/i)).toBeInTheDocument();
      expect(screen.getAllByRole('checkbox')[2]).toBeDisabled();
    });

    it('submits the order line id and variant, not just the product id', async () => {
      await openPicker();
      fireEvent.click(screen.getAllByRole('checkbox')[1]);
      fireEvent.change(screen.getByPlaceholderText(/e\.g\. Customer brought/i), { target: { value: 'Walk-in' } });

      mockApi.post.mockResolvedValue({ request: { _id: 'ret000002' } } as never);
      fireEvent.click(screen.getByRole('button', { name: /record return/i }));

      await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
        API_ENDPOINTS.RETURN_OFFLINE_CREATE,
        expect.objectContaining({
          orderId: 'ord1',
          items: [expect.objectContaining({ itemId: 'line-b', productId: 'prod-1', variantId: 'var-beige', quantity: 2 })],
        }),
      ));
    });
  });
});
