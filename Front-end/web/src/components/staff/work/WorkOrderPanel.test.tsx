import React from 'react';
import { within, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AuthContext from '@/context/AuthContext';
import WorkOrderPanel from './WorkOrderPanel';
import type { WorkOrder } from './types';
import refundApi from '@/lib/api';

const get = jest.fn();
const post = jest.fn();
// The courier list the "Delivery partner" dropdown reads (GET /orders/tracking/carriers),
// answered here whatever each test's `get` mock returns for the order.
const mockCarriers = {
  success: true,
  carriers: [
    { code: 'FEDEX', name: 'FedEx' },
    { code: 'VRL', name: 'VRL', deliveryPartner: true },
    { code: 'DELHIVERY', name: 'Delhivery', deliveryPartner: true },
    { code: 'DTDC', name: 'DTDC', deliveryPartner: true },
    { code: 'TRACKON', name: 'Trackon', deliveryPartner: true },
    { code: 'SHREE_TIRUPATI', name: 'Shree Tirupati Courier', deliveryPartner: true },
    { code: 'OTHER', name: 'Other courier', custom: true, deliveryPartner: true },
  ],
};
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => (a[0] === '/orders/tracking/carriers' ? Promise.resolve(mockCarriers) : get(...a)),
    post: (...a: unknown[]) => post(...a),
  },
}));

/** Choose a delivery partner once the list has loaded. */
async function pickPartner(label: string, code: string) {
  const select = await screen.findByLabelText(label);
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select, { target: { value: code } });
}
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) },
}));

// The rating box has its own tests (components/orderRating); here only where it mounts.
jest.mock('@/components/installerRequests/OrderInstallerCard', () => ({ __esModule: true, default: ({ orderId }: { orderId: string }) => <div data-testid="order-installer">{orderId}</div> }));
jest.mock('@/components/orderRating/PanelOrderRating', () => ({
  __esModule: true,
  default: ({ orderId }: { orderId: string }) => <div data-testid="order-rating">rating box {orderId}</div>,
}));

// The money-sent-back form has its own tests (components/admin/OrderPriceCorrections); here only who gets it.
jest.mock('@/components/admin/OrderPriceCorrections', () => ({
  __esModule: true,
  default: ({ orderId }: { orderId: string }) => <div data-testid="price-corrections">refunds form {orderId}</div>,
}));

const base: WorkOrder = {
  id: 'o1', orderNumber: 'ORD1', createdAt: '2026-10-06T05:00:00Z', enteredAt: '2026-10-06T05:00:00Z',
  status: 'processing', paymentStatus: 'paid', totalAmount: 6000, source: 'website', soldBy: 'Website',
  customer: { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543210' }, city: 'Kochi, Kerala',
  summary: 'Needs stock check', needs: ['procurement'], inWorkflow: true, owesGoodie: false,
  shippingAddress: { addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
  payment: { razorpayPaymentId: 'pay_1', method: 'upi' },
  lines: [{
    itemId: 'i1', name: 'Snorkel', variantLabel: null, quantity: 1, price: 6000,
    stage: 'stock_check', stageLabel: 'Needs stock check', stock: 'pending', supplierName: '', paymentInitiatedAt: null,
    refundRequestedAt: null, accountsApprovedAt: null, unshipped: 1, actions: ['in_stock', 'ordered', 'out_of_stock'],
  }],
  parcels: [], cancellations: [], history: [], canShip: false, canDispatchOwn: false, canContactCustomer: true,
};

const renderPanel = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WorkOrderPanel orderId="o1" />
  </QueryClientProvider>,
);

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('WorkOrderPanel', () => {
  it('has copy icons for the order number, the payment id and each line\'s SKU', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, lines: [{ ...base.lines[0], sku: 'SNK-HLX-01' }] } });
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Copy order number ORD1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy payment ID pay_1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy SKU SNK-HLX-01' })).toBeInTheDocument();
  });

  it('an unpaid order never reads as paid', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, paymentStatus: 'pending' } });
    renderPanel();
    expect(await screen.findByText((_, el) => el?.tagName === 'P' && el.textContent === '₹6,000 · not paid yet')).toBeInTheDocument();
    expect(screen.queryByText(/₹6,000 paid/)).not.toBeInTheDocument();
  });

  it('offers "Download summary" on a paid order only', async () => {
    get.mockResolvedValue({ success: true, order: base });
    const { unmount } = renderPanel();
    expect(await screen.findByRole('button', { name: 'Download summary' })).toBeInTheDocument();
    unmount();
    get.mockResolvedValue({ success: true, order: { ...base, paymentStatus: 'pending' } });
    renderPanel();
    await screen.findByRole('button', { name: 'Copy order number ORD1' });
    expect(screen.queryByRole('button', { name: 'Download summary' })).not.toBeInTheDocument();
  });

  it('no SKU row when the product has none', async () => {
    get.mockResolvedValue({ success: true, order: base });
    renderPanel();
    await screen.findByRole('button', { name: 'Copy order number ORD1' });
    expect(screen.queryByRole('button', { name: /Copy SKU/ })).not.toBeInTheDocument();
  });

  it('shows procurement its stock buttons and records "in stock"', async () => {
    get.mockResolvedValue({ success: true, order: base });
    post.mockResolvedValue({ success: true, order: { ...base, lines: [{ ...base.lines[0], stage: 'to_ship', stageLabel: 'In stock — to ship', actions: ['ordered', 'out_of_stock', 'ship'] }] } });
    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: 'In stock' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/lines/i1/stock', { stock: 'in_stock' }));
    expect(await screen.findByText('In stock — to ship')).toBeInTheDocument();
  });

  it('no separate "Ordered from supplier" button: the product offers "Request supplier payment" instead', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
      ? { requests: [] }
      : { success: true, order: { ...base, canShip: true } }));
    renderPanel();
    expect(await screen.findByRole('button', { name: /Request supplier payment/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ordered from supplier' })).not.toBeInTheDocument();
  });

  it('shows nothing to press when the server grants no actions', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, lines: [{ ...base.lines[0], actions: [] }] } });
    renderPanel();
    await screen.findByText('Snorkel');
    expect(screen.queryByRole('button', { name: /stock|supplier|refund/i })).not.toBeInTheDocument();
  });

  it('requires a note to send a refund back', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, lines: [{ ...base.lines[0], stage: 'accounts_approval', stageLabel: 'Refund — waiting for accounts', actions: ['approve', 'reject'] }] } });
    post.mockResolvedValue({ success: true, order: base });
    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    const send = screen.getByRole('button', { name: 'Send back to sales' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Customer will wait' } });
    fireEvent.click(send);

    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/lines/i1/refund', { approve: false, note: 'Customer will wait' }));
  });

  it('shows why a refund failed and lets accounts retry it', async () => {
    const failed = {
      id: 'c1', items: [{ name: 'Snorkel', quantity: 1 }], reason: 'out_of_stock', cancelledAt: '2026-10-07T05:00:00Z',
      refundStatus: 'failed', refundAmount: 6000, refundFailure: 'Gateway timeout', canSendRefund: true,
    };
    get.mockResolvedValue({ success: true, order: { ...base, cancellations: [failed] } });
    post.mockResolvedValue({ success: true, order: { ...base, cancellations: [{ ...failed, refundStatus: 'processing', refundFailure: '', canSendRefund: false }] } });
    renderPanel();

    expect(await screen.findByText('Gateway timeout')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry refund' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/refunds/c1/send', {}));
    expect(await screen.findByText(/Refund sent/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry refund' })).not.toBeInTheDocument();
  });

  describe('Check Razorpay in the team panel', () => {
    const failed = {
      id: 'c1', items: [{ name: 'Snorkel', quantity: 1 }], reason: 'out_of_stock', cancelledAt: null,
      refundStatus: 'failed', refundAmount: 6000, refundFailure: 'Access is forbidden', canSendRefund: false,
    };

    it('asks the server to check Razorpay and reloads the order when a refund was found', async () => {
      const check = jest.spyOn(refundApi, 'post').mockResolvedValue({ message: 'Found ₹6000 refunded on Razorpay and recorded it.', recorded: [{}], settled: [], unmatched: [] } as never);
      // Before the check the refund reads failed; once the check has run, the server's
      // fresh copy of the order has it completed.
      get.mockImplementation(() => Promise.resolve({ success: true, order: check.mock.calls.length
        ? { ...base, canCheckRazorpay: false, cancellations: [{ ...failed, refundStatus: 'completed', refundFailure: '' }] }
        : { ...base, canCheckRazorpay: true, cancellations: [failed] } }));
      renderPanel();

      fireEvent.click(await screen.findByRole('button', { name: 'Check Razorpay' }));

      await waitFor(() => expect(check).toHaveBeenCalledWith('/orders/o1/refunds/check-razorpay', {}));
      // The refund is now recorded: the status reads Refunded and nothing is left to press.
      expect(await screen.findByText(/Refunded/)).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Check Razorpay' })).not.toBeInTheDocument());
      expect(screen.queryByRole('button', { name: /retry refund|send refund/i })).not.toBeInTheDocument();
      check.mockRestore();
    });

    it('is not shown unless the server allows it (other teams, or nothing unfinished)', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, cancellations: [failed] } });
      renderPanel();
      await screen.findByText('Access is forbidden');
      expect(screen.queryByRole('button', { name: 'Check Razorpay' })).not.toBeInTheDocument();
    });
  });

  describe('refund status by hand', () => {
    const owed = {
      id: 'c1', items: [{ name: 'Snorkel', quantity: 1 }], reason: 'out_of_stock', cancelledAt: null,
      refundStatus: 'failed', refundAmount: 6000, refundFailure: 'Access is forbidden', canSendRefund: false, canMarkRefunded: true,
    };
    const paidByHand = {
      ...owed, refundStatus: 'completed', refundFailure: '', canMarkRefunded: false, canMarkNotRefunded: true,
      refundPaidBy: { method: 'bank_transfer', reference: 'UTR-991' },
    };

    it('"Mark as refunded" asks how it was paid and the reference, then sends them', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, cancellations: [owed] } });
      post.mockResolvedValue({ success: true, order: { ...base, cancellations: [paidByHand] } });
      renderPanel();

      fireEvent.click(await screen.findByRole('button', { name: 'Mark as refunded' }));
      expect(screen.getByRole('button', { name: /Record refund/ })).toBeDisabled(); // no reference yet
      fireEvent.change(screen.getByLabelText(/Reference/), { target: { value: 'UTR-991' } });
      fireEvent.click(screen.getByRole('button', { name: /Record refund/ }));

      await waitFor(() => expect(post).toHaveBeenCalledWith(
        '/staff/work/orders/o1/refunds/c1/mark-refunded',
        expect.objectContaining({ offlineMethod: 'bank_transfer', reference: 'UTR-991', amount: 6000 }),
      ));
      // Now it reads Refunded, shows how it was paid, and offers no refund button.
      expect(await screen.findByText(/ref UTR-991/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Mark as refunded' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /retry refund|send refund/i })).not.toBeInTheDocument();
    });

    it('"Mark as not refunded" needs a reason', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, cancellations: [paidByHand] } });
      post.mockResolvedValue({ success: true, order: { ...base, cancellations: [{ ...owed, refundStatus: 'pending', refundFailure: '' }] } });
      const ask = jest.spyOn(window, 'prompt');
      renderPanel();
      const button = await screen.findByRole('button', { name: 'Mark as not refunded' });

      ask.mockReturnValueOnce('no');
      fireEvent.click(button);
      expect(post).not.toHaveBeenCalled();

      ask.mockReturnValueOnce(null); // pressed Cancel
      fireEvent.click(button);
      expect(post).not.toHaveBeenCalled();

      ask.mockReturnValueOnce('The bank returned the transfer');
      fireEvent.click(button);
      await waitFor(() => expect(post).toHaveBeenCalledWith(
        '/staff/work/orders/o1/refunds/c1/mark-not-refunded', { reason: 'The bank returned the transfer' }));
      ask.mockRestore();
    });

    it('shows neither button unless the server allows it', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, cancellations: [{ ...owed, canMarkRefunded: false }] } });
      renderPanel();
      await screen.findByText('Access is forbidden');
      expect(screen.queryByRole('button', { name: /mark as (not )?refunded/i })).not.toBeInTheDocument();
    });
  });

  it('offers no refund button when the server does not allow it', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, cancellations: [{
      id: 'c1', items: [{ name: 'Snorkel', quantity: 1 }], reason: 'out_of_stock', cancelledAt: null,
      refundStatus: 'failed', refundAmount: 6000, refundFailure: 'Gateway timeout', canSendRefund: false,
    }] } });
    renderPanel();
    await screen.findByText('Gateway timeout');
    expect(screen.queryByRole('button', { name: /retry refund|send refund/i })).not.toBeInTheDocument();
  });

  it('uploads the supplier proof as multipart with the CSRF header', async () => {
    const shippable = { ...base, canShip: true, lines: [{ ...base.lines[0], stage: 'with_supplier' as const, actions: ['ship' as const] }] };
    get.mockResolvedValue({ success: true, order: shippable });
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();

    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'proof.jpg', { type: 'image/jpeg' });
    fireEvent.change(await screen.findByLabelText('Dispatch photo'), { target: { files: [file] } });
    await pickPartner('Delivery partner (if known)', 'DELHIVERY');
    fireEvent.click(screen.getByRole('button', { name: /upload proof/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/staff/work/orders/o1/ship');
    expect(init.headers['X-XSRF-TOKEN']).toBe('t');
    expect(init.headers['Content-Type']).toBeUndefined();
    const form = init.body as FormData;
    expect(form.get('courierCode')).toBe('DELHIVERY');
    expect(form.get('courierName')).toBe('Delhivery');
    expect(form.get('courierUrl')).toBeNull();
    expect(JSON.parse(form.get('itemIds') as string)).toEqual(['i1']);
    expect(form.get('photo')).toBeInstanceOf(Blob);
  });

  it('sends several proofs in one dispatch — photos and a PDF receipt', async () => {
    const shippable = { ...base, canShip: true, lines: [{ ...base.lines[0], stage: 'with_supplier' as const, actions: ['ship' as const] }] };
    get.mockResolvedValue({ success: true, order: shippable });
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();
    const jpg = (n: string) => new File([new Uint8Array([0xff, 0xd8, 0xff])], n, { type: 'image/jpeg' });
    fireEvent.change(await screen.findByLabelText('Dispatch photo'), { target: { files: [jpg('box.jpg'), jpg('label.jpg')] } });
    fireEvent.change(screen.getByLabelText('Dispatch photo'), { target: { files: [new File(['%PDF-1.4'], 'receipt.pdf', { type: 'application/pdf' })] } });
    expect(screen.getByText('Add another (3 of 20)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /upload proof/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.getAll('photo').map((f) => (f as File).name)).toEqual(['box.jpg', 'label.jpg', 'receipt.pdf']);
  });

  it('shows every proof on a parcel (a PDF as a tile), and the edit form removes ticked ones and adds new', async () => {
    const parcel = {
      id: 's1', sequence: 1, status: 'shipped' as const, courier: 'Delhivery', trackingNumber: 'DL1', shippedAt: null, deliveredAt: null,
      items: [], photoUrl: '/api/v1/staff/work/orders/o1/parcels/s1/photo', canMarkDelivered: false, canEdit: true,
      photos: [
        { id: 'legacy', url: '/api/v1/staff/work/orders/o1/parcels/s1/photos/legacy', contentType: 'image/jpeg', name: '' },
        { id: 'p2', url: '/api/v1/staff/work/orders/o1/parcels/s1/photos/p2', contentType: 'application/pdf', name: 'receipt.pdf' },
      ],
    };
    get.mockResolvedValue({ success: true, order: { ...base, parcels: [parcel] } });
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();
    const list = await screen.findByRole('list', { name: 'Proof for parcel 1' });
    expect(within(list).getByRole('img', { name: 'Dispatch photo 1 for parcel 1' })).toHaveAttribute('src', parcel.photos[0].url);
    expect(within(list).getByText(/PDF/).closest('a')).toHaveAttribute('href', parcel.photos[1].url);
    expect(screen.getByRole('button', { name: /Share 2 files/ })).toBeInTheDocument(); // one is a PDF

    fireEvent.click(screen.getByRole('button', { name: /Edit dispatch details/ }));
    fireEvent.click(screen.getByLabelText('Remove proof 1'));
    fireEvent.change(screen.getByLabelText('Add photos or PDFs (optional)'), { target: { files: [new File(['x'], 'new.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/staff/work/orders/o1/parcels/s1');
    expect(init.method).toBe('PUT');
    const form = init.body as FormData;
    expect(JSON.parse(form.get('removePhotoIds') as string)).toEqual(['legacy']);
    expect(form.getAll('photo').map((f) => (f as File).name)).toEqual(['new.jpg']);
  });

  it('shows the parcel partner and tracking number with copy and open-tracking-page icons', async () => {
    const parcel = {
      id: 's1', sequence: 1, status: 'shipped' as const, courier: 'VRL', courierCode: 'VRL',
      courierUrl: 'https://www.vrlgroup.in/Tracking/TrackShipment', trackingNumber: 'VRL123', shippedAt: null, deliveredAt: null,
      items: [], photoUrl: null, canMarkDelivered: false,
    };
    get.mockResolvedValue({ success: true, order: { ...base, parcels: [parcel] } });
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Copy tracking number VRL123' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Open VRL's tracking page/ });
    expect(link).toHaveAttribute('href', parcel.courierUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('an older parcel (courier typed, no partner code) still shows, and the edit form maps it to the partner', async () => {
    const parcel = {
      id: 's1', sequence: 1, status: 'shipped' as const, courier: 'Delhivery', trackingNumber: 'DL1', shippedAt: null, deliveredAt: null,
      items: [], photoUrl: null, canMarkDelivered: false, canEdit: true,
    };
    get.mockResolvedValue({ success: true, order: { ...base, parcels: [parcel] } });
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();
    expect(await screen.findByText('Delhivery')).toBeInTheDocument();
    expect(screen.getByText('DL1')).toBeInTheDocument();
    // No link from an older server: the icon simply isn't there.
    expect(screen.queryByRole('link', { name: /tracking page/ })).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: /Edit dispatch details/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Edit dispatch details/ }));
    const edit = screen.getByRole('form', { name: 'Edit dispatch details for parcel 1' });
    expect(within(edit).getByLabelText('Delivery partner')).toHaveValue('DELHIVERY');
    fireEvent.change(within(edit).getByLabelText('Delivery partner'), { target: { value: 'DTDC' } });
    fireEvent.click(within(edit).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get('courierCode')).toBe('DTDC');
    expect(form.get('courierName')).toBe('DTDC');
    expect(form.get('trackingNumber')).toBe('DL1');
  });

  it('takes a pasted screenshot as the dispatch photo, exactly like a chosen one', async () => {
    const shippable = { ...base, canShip: true, lines: [{ ...base.lines[0], stage: 'with_supplier' as const, actions: ['ship' as const] }] };
    get.mockResolvedValue({ success: true, order: shippable });
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();

    const courier = await screen.findByLabelText('Tracking number (if on the photo)');
    expect(screen.getByText(/or paste a screenshot/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /upload proof/i })).toBeDisabled();
    const shot = new File([new Uint8Array([0x89, 0x50])], 'image.png', { type: 'image/png' });
    fireEvent.paste(courier, { clipboardData: { files: [shot], items: [], types: ['Files'] } });
    expect(await screen.findByText(/^screenshot-.*\.png$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /upload proof/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/staff/work/orders/o1/ship');
    expect((fetchMock.mock.calls[0][1].body as FormData).get('photo')).toBeInstanceOf(Blob);
  });

  it('starts with every item ticked ("ship all"), including unchecked ones, and can send part', async () => {
    const two = {
      ...base, canShip: true, lines: [
        { ...base.lines[0], stage: 'with_supplier' as const, actions: ['ship' as const] },
        { ...base.lines[0], itemId: 'i2', name: 'Floor mat', stage: 'stock_check' as const, actions: ['in_stock' as const, 'ship' as const] },
      ],
    };
    get.mockResolvedValue({ success: true, order: two });
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();

    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'proof.jpg', { type: 'image/jpeg' });
    fireEvent.change(await screen.findByLabelText('Dispatch photo'), { target: { files: [file] } });
    expect(screen.getByText(/not stock-checked — will be marked in stock/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload proof & ship all items' })).toBeEnabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'All items' }));
    expect(screen.getByRole('button', { name: /ship 0 of 2/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Floor mat/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Upload proof & ship 1 of 2 items' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse((fetchMock.mock.calls[0][1].body as FormData).get('itemIds') as string)).toEqual(['i2']);
  });

  it('a made-to-order item with its supplier balance unpaid is not offered for shipping — the rest still are', async () => {
    // Regression: it was ticked under "ship all", and the server then refused the whole parcel.
    const two = {
      ...base, canShip: true, lines: [
        { ...base.lines[0], stage: 'with_supplier' as const, actions: ['ship' as const] },
        { ...base.lines[0], itemId: 'i2', name: 'Floor mat', stage: 'with_supplier' as const, actions: ['ship' as const] },
      ],
    };
    const deal = { id: 'd1', itemIds: ['i1'], itemNames: ['Snorkel'], fullyPaid: false, balanceDue: 19000, currency: 'INR', payments: [], history: [], can: { raise: false, edit: false, remove: false } };
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
      ? { requests: [], deals: [deal] }
      : { success: true, order: two }));
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    renderPanel();

    const held = await screen.findByRole('list', { name: 'Waiting for the supplier balance' });
    expect(held).toHaveTextContent('Snorkel: Supplier balance ₹19,000 not paid yet — ship once it is paid.');
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'proof.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Dispatch photo'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload proof & mark shipped' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse((fetchMock.mock.calls[0][1].body as FormData).get('itemIds') as string)).toEqual(['i2']);
  });

  it('an item split across suppliers waits in "Ready to dispatch" until every part is paid', async () => {
    const two = {
      ...base, canShip: true, lines: [
        { ...base.lines[0], stage: 'to_ship' as const, actions: ['supplier_parts' as const], split: true,
          partsWaiting: 'Locking mount from Mount Co (not paid yet)',
          supplierParts: [
            { id: 'a', what: 'Jerry can', supplierName: 'Trek N Trade', status: 'active' as const, state: 'ordered' as const, paymentRef: '', orderedAt: null, createdAt: null, createdByName: '', replacedAt: null, replacedByName: '', replacedWith: null, replaces: null, reasonCode: '', reason: '' },
            { id: 'b', what: 'Locking mount', supplierName: 'Mount Co', status: 'active' as const, state: 'to_order' as const, paymentRef: '', orderedAt: null, createdAt: null, createdByName: '', replacedAt: null, replacedByName: '', replacedWith: null, replaces: null, reasonCode: '', reason: '' },
          ] },
        { ...base.lines[0], itemId: 'i2', name: 'Floor mat', stage: 'with_supplier' as const, actions: ['ship' as const] },
      ],
    };
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
      ? { requests: [], deals: [] }
      : { success: true, order: two }));
    renderPanel();
    const held = await screen.findByRole('list', { name: 'Waiting for the supplier balance' });
    expect(held).toHaveTextContent('Snorkel: Waiting for every supplier part — Locking mount from Mount Co (not paid yet)');
    expect(screen.getByText('Suppliers for this item')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request payment to Mount Co' })).toBeInTheDocument();
  });

  describe('dispatch per supplier part', () => {
    const sp = (over: Record<string, unknown>) => ({
      what: '', supplierName: '', status: 'active' as const, state: 'ordered' as const, paymentRef: '', orderedAt: null, createdAt: null,
      createdByName: '', replacedAt: null, replacedByName: '', replacedWith: null, replaces: null, reasonCode: '', reason: '',
      parcel: null, unshipped: 1, ...over,
    });
    const split = (parts: ReturnType<typeof sp>[], actions: string[] = ['ship_part']): WorkOrder => ({
      ...base, canShip: true, lines: [{
        ...base.lines[0], name: 'Profender Thunder Series Suspension Kit', stage: 'with_supplier' as const,
        stageLabel: 'Ordered From Supplier (1 of 2 parts shipped)', split: true, shipByPart: true, partsWaiting: '',
        actions: actions as WorkOrder['lines'][number]['actions'], supplierParts: parts as WorkOrder['lines'][number]['supplierParts'],
      }],
    });

    it('each part has its own block: part 1 shows its tracking, part 2 uploads with its partId', async () => {
      get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
        ? { requests: [], deals: [] }
        : { success: true, order: split([
          sp({ id: 'p1', partNo: 1, what: 'Item', supplierName: 'RK NEW POPULAR', unshipped: 0,
            parcel: { id: 's1', sequence: 1, status: 'shipped', courier: 'DTDC', trackingNumber: 'D123456', shippedAt: null, deliveredAt: null } }),
          sp({ id: 'p2', partNo: 2, what: 'Comfort Shackles', supplierName: 'India Motor Stores' }),
        ]) }));
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
      global.fetch = fetchMock as unknown as typeof fetch;
      renderPanel();

      const box = await screen.findByRole('region', { name: /Dispatch by supplier part/ });
      expect(box).toHaveTextContent('1 of 2 parts shipped');
      expect(box).toHaveTextContent('Shipped · Parcel 1 · DTDC · D123456');
      // No whole-item "Ready to dispatch — from the supplier" form for this item.
      expect(screen.queryByRole('button', { name: 'Upload proof & mark shipped' })).not.toBeInTheDocument();

      const form = within(box).getByRole('form', { name: 'Dispatch Part 2 · Comfort Shackles' });
      const photo = new File([new Uint8Array([0xff, 0xd8])], 'p.jpg', { type: 'image/jpeg' });
      fireEvent.change(within(form).getByLabelText('Dispatch photo for part 2'), { target: { files: [photo] } });
      fireEvent.change(within(form).getByLabelText('Tracking number (if on the photo)'), { target: { value: '456789' } });
      fireEvent.click(await within(form).findByRole('button', { name: 'Upload proof & mark part 2 shipped' }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/staff/work/orders/o1/ship');
      const sent = fetchMock.mock.calls[0][1].body as FormData;
      expect(sent.get('partId')).toBe('p2');
      expect(sent.get('itemIds')).toBe(JSON.stringify(['i1']));
      expect(sent.get('trackingNumber')).toBe('456789');
    });

    it('a part not paid yet says why and has no upload', async () => {
      get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
        ? { requests: [], deals: [] }
        : { success: true, order: split([
          sp({ id: 'p1', partNo: 1, what: 'Item', supplierName: 'RK NEW POPULAR' }),
          sp({ id: 'p2', partNo: 2, what: 'Comfort Shackles', supplierName: 'India Motor Stores', state: 'payment_pending', paymentRef: 'PR-0237' }),
        ]) }));
      renderPanel();
      const box = await screen.findByRole('region', { name: /Dispatch by supplier part/ });
      expect(box).toHaveTextContent('0 of 2 parts shipped');
      expect(box).toHaveTextContent('Supplier payment PR-0237 not paid yet — ship this part once it is paid.');
      expect(within(box).getAllByRole('form')).toHaveLength(1);
    });
  });

  it('records "Our warehouse" on an item', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, lines: [{ ...base.lines[0], actions: ['in_stock', 'own_stock', 'ordered', 'out_of_stock'] }] } });
    post.mockResolvedValue({ success: true, order: base });
    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: /Our warehouse/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/lines/i1/stock', { stock: 'own_stock' }));
  });

  describe('dispatch from our warehouse', () => {
    const ours = (over: Partial<WorkOrder> = {}): WorkOrder => ({
      ...base, canDispatchOwn: true, lines: [
        { ...base.lines[0], stage: 'own_stock', stageLabel: 'Our Warehouse', stock: 'own_stock', actions: ['dispatch_own', 'out_of_stock', 'stock_undo'] },
        { ...base.lines[0], itemId: 'i2', name: 'Floor mat', stage: 'own_stock', stageLabel: 'Our Warehouse', stock: 'own_stock', actions: ['dispatch_own', 'out_of_stock', 'stock_undo'] },
      ],
      ...over,
    });

    it('Other: asks for the partner name and tracking page, refuses a javascript: link, sends an https one', async () => {
      get.mockResolvedValue({ success: true, order: ours() });
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
      global.fetch = fetchMock as unknown as typeof fetch;
      renderPanel();

      // The dropdown lists exactly the partners, in the server's order, "Other" last — not FedEx.
      const select = await screen.findByLabelText('Delivery partner');
      await waitFor(() => expect(select).toBeEnabled());
      expect(within(select).getAllByRole('option').map((o) => o.textContent))
        .toEqual(['Choose…', 'VRL', 'Delhivery', 'DTDC', 'Trackon', 'Shree Tirupati Courier', 'Other']);
      expect(screen.queryByLabelText('Partner name')).not.toBeInTheDocument();

      fireEvent.change(select, { target: { value: 'OTHER' } });
      fireEvent.change(screen.getByLabelText('Partner name'), { target: { value: 'Ram Transport' } });
      fireEvent.change(screen.getByLabelText('Tracking page link (optional)'), { target: { value: 'javascript:alert(1)' } });
      fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: 'RT1' } });
      expect(screen.getByText('Use a web link starting with http:// or https://')).toBeInTheDocument();
      const send = screen.getByRole('button', { name: 'Dispatch all items' });
      expect(send).toBeDisabled();
      fireEvent.submit(screen.getByRole('form', { name: 'Dispatch from our warehouse' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/http:\/\/ or https:\/\//);
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText('Tracking page link (optional)'), { target: { value: 'https://ramtransport.in/track' } });
      fireEvent.click(send);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const body = fetchMock.mock.calls[0][1].body as FormData;
      expect(body.get('courierCode')).toBe('OTHER');
      expect(body.get('courierName')).toBe('Ram Transport');
      expect(body.get('courierUrl')).toBe('https://ramtransport.in/track');
    });

    it('needs courier and tracking — no photo — and posts only those to dispatch-own', async () => {
      get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/') ? { requests: [] } : { success: true, order: ours() }));
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
      global.fetch = fetchMock as unknown as typeof fetch;
      renderPanel();

      expect(await screen.findByRole('form', { name: 'Dispatch from our warehouse' })).toBeInTheDocument();
      // No supplier route on these items: no supplier parcel form, no supplier payment button.
      expect(screen.queryByLabelText('Dispatch photo')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Request supplier payment/ })).not.toBeInTheDocument();

      const send = screen.getByRole('button', { name: 'Dispatch all items' });
      expect(send).toBeDisabled();
      await pickPartner('Delivery partner', 'DELHIVERY');
      expect(send).toBeDisabled(); // tracking still missing
      fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: 'DL555' } });
      expect(send).toBeEnabled();
      fireEvent.click(screen.getByRole('checkbox', { name: /Floor mat/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Dispatch 1 of 2 items' }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('/api/v1/staff/work/orders/o1/dispatch-own');
      expect(init.headers['X-XSRF-TOKEN']).toBe('t');
      const body = init.body as FormData;
      expect(body.get('courierCode')).toBe('DELHIVERY');
      expect(body.get('courierName')).toBe('Delhivery');
      expect(body.get('trackingNumber')).toBe('DL555');
      expect(JSON.parse(body.get('itemIds') as string)).toEqual(['i1']);
      expect(body.get('photo')).toBeNull();
    });

    it('sends the photo when one is added, and says to pack the free gift', async () => {
      get.mockResolvedValue({ success: true, order: ours({ owesGoodie: true }) });
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, order: base }) });
      global.fetch = fetchMock as unknown as typeof fetch;
      renderPanel();

      expect(await screen.findByText(/Put the free gift in this box/)).toBeInTheDocument();
      await pickPartner('Delivery partner', 'DELHIVERY');
      fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: 'DL555' } });
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'parcel.jpg', { type: 'image/jpeg' });
      fireEvent.change(screen.getByLabelText('Parcel photo (optional)'), { target: { files: [file] } });
      fireEvent.click(screen.getByRole('button', { name: 'Dispatch all items' }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect((fetchMock.mock.calls[0][1].body as FormData).get('photo')).toBeInstanceOf(Blob);
    });

    it('shows the server\'s refusal', async () => {
      get.mockResolvedValue({ success: true, order: ours() });
      global.fetch = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ message: 'Only items marked "Our Warehouse" can go in this parcel. Refresh and choose again.' }) }) as unknown as typeof fetch;
      renderPanel();

      await pickPartner('Delivery partner', 'DELHIVERY');
      fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: 'DL555' } });
      fireEvent.click(screen.getByRole('button', { name: 'Dispatch all items' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/Only items marked "Our Warehouse"/);
    });

    it('the WhatsApp message promises a photo only when the parcel has one', async () => {
      get.mockResolvedValue({
        success: true,
        order: {
          ...base,
          parcels: [{ id: 's1', sequence: 1, status: 'shipped', courier: 'Delhivery', trackingNumber: 'DL555', shippedAt: null, deliveredAt: null, items: [{ name: 'Snorkel', quantity: 1 }], photoUrl: null, canMarkDelivered: false }],
        },
      });
      renderPanel();
      const href = decodeURIComponent((await screen.findByRole('link', { name: /send to customer/i })).getAttribute('href') || '');
      expect(href).toMatch(/Tracking number: DL555/);
      expect(href).not.toMatch(/photo/);
    });
  });

  describe('operations: courier progress on a parcel in transit', () => {
    const parcel = {
      id: 's1', sequence: 1, status: 'shipped', courier: 'Delhivery', trackingNumber: 'DL1', shippedAt: null, deliveredAt: null,
      items: [{ name: 'Snorkel', quantity: 1 }], photoUrl: null, canMarkDelivered: true, canAddStep: true, stepCount: 2,
      steps: [
        { status: 'in_transit' as const, label: 'In transit', note: 'Reached Kochi', at: '2026-10-27T05:00:00Z', by: 'Omar' },
        { status: 'picked_up' as const, label: 'Picked up', note: '', at: '2026-10-26T05:00:00Z', by: 'Omar' },
      ],
    };

    it('lists the updates, newest first, and posts a new one with the count it saw', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, parcels: [parcel] } });
      post.mockResolvedValue({ success: true, order: base });
      renderPanel();

      const list = await screen.findByRole('list', { name: 'Updates for parcel 1' });
      expect(list).toHaveTextContent(/In transit · Reached Kochi/);
      expect(list).toHaveTextContent(/Omar/);

      expect(screen.queryByRole('button', { name: 'Save update' })).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Parcel 1 status'), { target: { value: 'delivery_failed' } });
      fireEvent.change(screen.getByLabelText('Parcel 1 note'), { target: { value: ' Customer not at home ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save update' }));

      await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/parcels/s1/steps',
        { status: 'delivery_failed', note: 'Customer not at home', expectedSteps: 2 }));
    });

    it('no update form without the permission, or once delivered', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, parcels: [{ ...parcel, canAddStep: false }] } });
      renderPanel();
      await screen.findByRole('list', { name: 'Updates for parcel 1' });
      expect(screen.queryByLabelText('Parcel 1 status')).not.toBeInTheDocument();
    });
  });

  it('gives the sales person a WhatsApp message with the tracking number', async () => {
    get.mockResolvedValue({
      success: true,
      order: {
        ...base,
        parcels: [{ id: 's1', sequence: 1, status: 'shipped', courier: 'Delhivery', trackingNumber: 'DL123', shippedAt: null, deliveredAt: null, items: [{ name: 'Snorkel', quantity: 1 }], photoUrl: '/api/v1/staff/work/orders/o1/parcels/s1/photo', canMarkDelivered: false }],
      },
    });
    renderPanel();

    const link = await screen.findByRole('link', { name: /send to customer/i });
    const href = decodeURIComponent(link.getAttribute('href') || '');
    expect(href).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
    expect(href).toMatch(/Tracking number: DL123/);
    expect(screen.getByRole('img', { name: /dispatch photo/i })).toHaveAttribute('src', '/api/v1/staff/work/orders/o1/parcels/s1/photo');
  });

  it('hides "Send to customer" from teams that do not contact customers', async () => {
    get.mockResolvedValue({
      success: true,
      order: {
        ...base,
        canContactCustomer: false,
        parcels: [{ id: 's1', sequence: 1, status: 'shipped', courier: '', trackingNumber: '', shippedAt: null, deliveredAt: null, items: [], photoUrl: '/p', canMarkDelivered: true }],
      },
    });
    renderPanel();
    expect(await screen.findByRole('button', { name: /mark delivered/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /send to customer/i })).not.toBeInTheDocument();
  });

  it('shows the server\'s message when an action is refused', async () => {
    get.mockResolvedValue({ success: true, order: base });
    post.mockRejectedValue({ rawData: { message: 'Someone else just updated this item. Refresh and try again.' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'In stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Someone else just updated/);
  });

  describe('undo and dispatch corrections', () => {
    it('shows Undo when the server allows it, and asks before undoing the stock decision', async () => {
      get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
        ? { requests: [] }
        : { success: true, order: { ...base, lines: [{ ...base.lines[0], stage: 'to_ship', stageLabel: 'In Stock', stock: 'in_stock', actions: ['out_of_stock', 'ship', 'stock_undo'] }] } }));
      post.mockResolvedValue({ success: true, order: base });
      window.confirm = jest.fn(() => true);
      renderPanel();
      fireEvent.click(await screen.findByRole('button', { name: /^Undo$/ }));
      await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/lines/i1/undo-stock', {}));
      expect(screen.queryByRole('button', { name: /Payment initiated/ })).not.toBeInTheDocument();
    });

    it('a stage shows its own colour: Payment Pending is red', async () => {
      get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests/order/')
        ? { requests: [] }
        : { success: true, order: { ...base, lines: [{ ...base.lines[0], stage: 'payment_pending', stageLabel: 'Payment Pending', actions: [] }] } }));
      renderPanel();
      // The line's stage pill (the journey tracker above it names the step too).
      const pill = (await screen.findAllByText('Payment Pending')).find((el) => el.tagName === 'SPAN');
      expect(pill!.className).toMatch(/bg-red-100/);
      // …and the panel opens with the order's journey, the current step marked.
      const journey = screen.getByRole('list', { name: /^Journey of / });
      expect(within(journey).getByText('Payment Pending').closest('li')).toHaveAttribute('aria-current', 'step');
    });
  });

  it('operations can put a parcel marked delivered by mistake back in transit, after confirming', async () => {
    const delivered = { ...base, parcels: [{ id: 's1', sequence: 1, status: 'delivered' as const, courier: '', trackingNumber: '', shippedAt: null, deliveredAt: null, items: [], photoUrl: '/p', canMarkDelivered: false, canUndoDelivered: true }] };
    get.mockResolvedValue({ success: true, order: delivered });
    post.mockResolvedValue({ success: true, order: base });
    renderPanel();
    (window.confirm as jest.Mock).mockReturnValueOnce(false);
    fireEvent.click(await screen.findByRole('button', { name: /Undo delivered/ }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Undo delivered/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/undo-delivered', { shipmentId: 's1' }));
  });

  it('no Undo delivered button without the permission', async () => {
    get.mockResolvedValue({ success: true, order: { ...base, parcels: [{ id: 's1', sequence: 1, status: 'delivered' as const, courier: '', trackingNumber: '', shippedAt: null, deliveredAt: null, items: [], photoUrl: '/p', canMarkDelivered: false }] } });
    renderPanel();
    await screen.findByText(/Parcel 1/);
    expect(screen.queryByRole('button', { name: /Undo delivered/ })).toBeNull();
  });

  describe('customer rating ("Get rating link")', () => {
    it('shows on a delivered sales order', async () => {
      get.mockResolvedValue({ success: true, order: { ...base, source: 'sales', soldBy: 'Nevin', status: 'delivered' } });
      renderPanel();
      expect(await screen.findByTestId('order-rating')).toHaveTextContent('rating box o1');
    });

    it.each([
      ['a website order', { source: 'website' as const, status: 'delivered' }],
      ['a sales order not delivered yet', { source: 'sales' as const, status: 'shipped' }],
      ['a cancelled sales order', { source: 'sales' as const, status: 'cancelled' }],
    ])('is not mounted (no rating request) on %s', async (_label, extra) => {
      get.mockResolvedValue({ success: true, order: { ...base, ...extra } });
      renderPanel();
      await screen.findByRole('button', { name: 'Copy order number ORD1' });
      expect(screen.queryByTestId('order-rating')).toBeNull();
    });
  });
});

describe('delivery fee refunds / price corrections form', () => {
  const asUser = (user: object | null) => render(
    <AuthContext.Provider value={{ user } as never}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkOrderPanel orderId="o1" />
      </QueryClientProvider>
    </AuthContext.Provider>,
  );

  it('Accounts get the form on the order — they create refunds', async () => {
    get.mockResolvedValue({ success: true, order: base });
    asUser({ role: 'staff', staff: { team: 'accounts', isHead: false, active: true } });
    expect(await screen.findByTestId('price-corrections')).toHaveTextContent('o1');
  });

  it('other staff do not get it (the server refuses them too)', async () => {
    get.mockResolvedValue({ success: true, order: base });
    asUser({ role: 'staff', staff: { team: 'sales', isHead: true, active: true } });
    expect(await screen.findByText('Snorkel')).toBeInTheDocument();
    expect(screen.queryByTestId('price-corrections')).not.toBeInTheDocument();
  });
});
