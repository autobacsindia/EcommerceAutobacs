/**
 * Courier partners (kept apart from suppliers): the list with each partner's
 * outstanding total, recording a payment, the accounts payments view, and the
 * admin paying a partner's approved payments in one transfer — the same Pay click
 * retried sends the same key, so the server records it once.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CourierPartners from './CourierPartners';
import CourierPayQueue from './CourierPayQueue';
import type { CourierPartner } from './couriers';
import type { PaymentRequest } from './api';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) },
}));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) },
}));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const DELHIVERY: CourierPartner = {
  id: 'c1', name: 'Delhivery', contactPerson: 'Rahul', phone: '9800000011', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'bank', upiId: '', accountName: 'Delhivery Ltd', accountNumber: '501000123456', accountMasked: 'XXXXXXXX3456', ifsc: 'HDFC0000001', swift: '', bankName: 'HDFC' },
  active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: '',
  can: { edit: true, recordPayment: true },
  totals: { waiting: 400, approved: 2150, onHold: 0, outstanding: 2550, paid: 850, pendingCount: 3 },
};
const req = (id: string, amount: number, over: Partial<PaymentRequest> = {}): PaymentRequest => ({
  id, number: `PR-${id}`, kind: 'expense', status: 'approved', statusLabel: 'Approved', team: 'operations', teamLabel: 'Operations',
  requestedBy: 'Omana', amount, category: 'courier_partner', categoryLabel: 'Courier partner payment', description: 'Pickups',
  payee: { name: 'Delhivery', method: 'bank' }, order: null, itemNames: [], customer: null, closedBy: '', courierPartner: { id: 'c1' },
  files: [], payment: null, decisionNote: '', history: [], createdAt: '2026-12-10T05:00:00Z',
  can: { approve: false, decline: false, pay: true, hold: true, cancel: false }, ...over,
} as PaymentRequest);

let fetchMock: jest.Mock;
beforeEach(() => {
  get.mockReset(); post.mockReset(); put.mockReset();
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ request: req('n1', 850, { status: 'submitted' }) }) });
  global.fetch = fetchMock as unknown as typeof fetch;
  window.confirm = jest.fn(() => true);
});

describe('courier partners list', () => {
  it('shows each partner\'s outstanding, waiting, approved and paid totals from the server', async () => {
    get.mockResolvedValue({ partners: [DELHIVERY], nextAfter: null, sort: 'name' });
    wrap(<CourierPartners canEdit />);
    expect(await screen.findByText('Delhivery')).toBeInTheDocument();
    expect(screen.getByText('₹2,550')).toBeInTheDocument();
    expect(screen.getByText(/₹400 waiting for accounts · ₹2,150 approved · ₹850 paid/)).toBeInTheDocument();
    expect(get.mock.calls[0][0]).toBe('/courier-partners?status=active');
  });

  it('accounts (no edit) sees no Add / Edit / Record buttons', async () => {
    get.mockResolvedValue({ partners: [{ ...DELHIVERY, can: { edit: false, recordPayment: false } }], nextAfter: null, sort: 'name' });
    wrap(<CourierPartners canEdit={false} />);
    await screen.findByText('Delhivery');
    expect(screen.queryByRole('button', { name: /Add courier partner/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
  });

  it('adds a partner through the courier API, not the supplier one', async () => {
    get.mockResolvedValue({ partners: [], nextAfter: null, sort: 'name' });
    post.mockResolvedValue({ partner: { ...DELHIVERY, id: 'c9', name: 'DTDC' } });
    wrap(<CourierPartners canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: /Add courier partner/ }));
    fireEvent.change(screen.getByLabelText('Courier partner name'), { target: { value: 'DTDC' } });
    fireEvent.click(screen.getByRole('radio', { name: 'UPI' }));
    fireEvent.change(screen.getByLabelText('UPI ID'), { target: { value: 'dtdc@okhdfc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save courier partner' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][0]).toBe('/courier-partners');
    expect(post.mock.calls[0][1]).toMatchObject({ name: 'DTDC', payment: { method: 'upi', upiId: 'dtdc@okhdfc' } });
    expect(await screen.findByText('Saved DTDC.')).toBeInTheDocument();
  });
});

describe('paid by their QR code', () => {
  const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'qr.png', { type: 'image/png' });
  const QR_PARTNER: CourierPartner = { ...DELHIVERY, id: 'c2', name: 'Local Transport', payment: { ...DELHIVERY.payment, method: 'qr', hasQr: true, accountName: '', accountNumber: '', accountMasked: '', ifsc: '', bankName: '' } };

  it('a new partner paid by QR: saves it, then uploads the picture to its own address', async () => {
    get.mockResolvedValue({ partners: [], nextAfter: null, sort: 'name' });
    post.mockResolvedValue({ partner: { ...QR_PARTNER, id: 'c9', payment: { ...QR_PARTNER.payment, hasQr: false } } });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ partner: { ...QR_PARTNER, id: 'c9' } }) });
    wrap(<CourierPartners canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: /Add courier partner/ }));
    fireEvent.change(screen.getByLabelText('Courier partner name'), { target: { value: 'Local Transport' } });
    fireEvent.click(screen.getByRole('radio', { name: 'QR code' }));
    // No picture yet: refused before anything is sent.
    fireEvent.click(screen.getByRole('button', { name: 'Save courier partner' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the picture of their QR code.');
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('QR code picture'), { target: { files: [png()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save courier partner' }));
    expect(await screen.findByText('Saved Local Transport.')).toBeInTheDocument();
    expect(post.mock.calls[0][1]).toMatchObject({ name: 'Local Transport', payment: { method: 'qr' } });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/courier-partners/c9/qr');
    expect((fetchMock.mock.calls[0][1].body as FormData).get('qr')).toBeInstanceOf(File);
  });

  it('the picture fails to upload: says so, and Save again retries only the picture (never a second partner)', async () => {
    get.mockResolvedValue({ partners: [], nextAfter: null, sort: 'name' });
    post.mockResolvedValue({ partner: { ...QR_PARTNER, id: 'c9', payment: { ...QR_PARTNER.payment, hasQr: false } } });
    fetchMock
      .mockResolvedValueOnce({ ok: false, json: async () => ({ message: 'Network error' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ partner: { ...QR_PARTNER, id: 'c9' } }) });
    wrap(<CourierPartners canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: /Add courier partner/ }));
    fireEvent.change(screen.getByLabelText('Courier partner name'), { target: { value: 'Local Transport' } });
    fireEvent.click(screen.getByRole('radio', { name: 'QR code' }));
    fireEvent.change(screen.getByLabelText('QR code picture'), { target: { files: [png()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save courier partner' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Saved, but the QR picture did not upload');
    fireEvent.click(screen.getByRole('button', { name: 'Save courier partner' }));
    expect(await screen.findByText('Saved Local Transport.')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('lists a QR partner as "QR code (scan to pay)"', async () => {
    get.mockResolvedValue({ partners: [QR_PARTNER], nextAfter: null, sort: 'name' });
    wrap(<CourierPartners canEdit />);
    expect(await screen.findByText(/QR code \(scan to pay\)/)).toBeInTheDocument();
  });

  it('the admin sees the QR to scan when paying a QR partner', async () => {
    const qrReq = (id: string, amount: number) => req(id, amount, {
      payee: { name: 'Local Transport', method: 'upi', upiId: '' },
      files: [{ id: `f${id}`, kind: 'qr', name: 'qr.png', contentType: 'image/png', bytes: 4 }],
    });
    get.mockImplementation((url: string) => Promise.resolve(url === '/courier-partners/to-pay'
      ? { groups: [{ id: 'c2', name: 'Local Transport', destination: 'UPI by QR (see the request)', count: 2, total: 1000, onHold: 0, onHoldTotal: 0, bankNotice: false, oneTransfer: true, oldestAt: '', newestAt: '' }], summary: { count: 1, total: 1000, onHoldTotal: 0 }, truncated: false }
      : { group: { id: 'c2', name: 'Local Transport', destination: 'UPI by QR (see the request)', total: 1000, oneTransfer: true, requests: [qrReq('a', 400), qrReq('b', 600)] } }));
    wrap(<CourierPayQueue canPay />);
    fireEvent.click(await screen.findByRole('button', { name: /Local Transport/ }));
    fireEvent.click(await screen.findByLabelText('Tick all'));
    const img = await screen.findByAltText('Local Transport payment QR');
    expect(img).toHaveAttribute('src', '/api/v1/payment-requests/a/files/fa');
  });
});

describe('recording a courier payment', () => {
  const open = async () => {
    get.mockResolvedValue({ partners: [DELHIVERY], nextAfter: null, sort: 'name' });
    wrap(<CourierPartners canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
  };

  it('sends the amount, what it is for and a form key — never pay details or a total of its own', async () => {
    await open();
    expect(screen.getByText(/HDFC · Delhivery Ltd · A\/c 501000123456/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount owed (₹)'), { target: { value: '850' } });
    fireEvent.change(screen.getByLabelText('What it is for'), { target: { value: 'Pickups 1–7 Dec' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/courier-partners/c1/payments');
    const form = init.body as FormData;
    expect(form.get('amount')).toBe('850');
    expect(form.get('description')).toBe('Pickups 1–7 Dec');
    expect(form.get('clientId')).toBeTruthy();
    expect(form.get('payee')).toBeNull();
    expect(await screen.findByText(/It waits for accounts to approve/)).toBeInTheDocument();
  });

  // 1100.1 * 100 is not a whole number in floating point, so about 1 in 8 paise
  // amounts were refused as "at most two decimals" (22 Dec 2026).
  it.each(['1100.1', '1234.35', '1149.99', '850.50'])('accepts the paise amount %s', async (amount) => {
    await open();
    fireEvent.change(screen.getByLabelText('Amount owed (₹)'), { target: { value: amount } });
    fireEvent.change(screen.getByLabelText('What it is for'), { target: { value: 'Pickups' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect((fetchMock.mock.calls[0][1].body as FormData).get('amount')).toBe(String(Number(amount)));
  });

  it('refuses a zero, negative or over-precise amount before sending', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('What it is for'), { target: { value: 'Pickups' } });
    for (const bad of ['0', '-5', '10.555']) {
      fireEvent.change(screen.getByLabelText('Amount owed (₹)'), { target: { value: bad } });
      fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('accounts: courier payments', () => {
  it('opens on Pending and asks the server by tab and partner', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/courier-partners/payments')
      ? { requests: [req('a', 850)], nextCursor: null, tab: 'pending' }
      : { partners: [DELHIVERY], nextAfter: null, sort: 'name' }));
    wrap(<CourierPartners canEdit={false} />);
    await screen.findByText('Delhivery');
    fireEvent.click(screen.getByRole('tab', { name: 'Payments' }));
    expect(await screen.findByText(/PR-a · Delhivery/)).toBeInTheDocument();
    expect(get.mock.calls.map((c) => c[0])).toContain('/courier-partners/payments?tab=pending');
    fireEvent.click(screen.getByRole('tab', { name: 'Paid' }));
    fireEvent.focus(screen.getByLabelText('Courier partner'));
    fireEvent.click(await screen.findByRole('option', { name: 'Delhivery' }));
    await waitFor(() => expect(get.mock.calls.map((c) => c[0])).toContain('/courier-partners/payments?tab=paid&partner=c1'));
  });
});

describe('the admin pays a courier partner in one transfer', () => {
  const setup = () => {
    get.mockImplementation((url: string) => Promise.resolve(url === '/courier-partners/to-pay'
      ? { groups: [{ id: 'c1', name: 'Delhivery', destination: 'HDFC XXXX3456', count: 3, total: 3000, onHold: 0, onHoldTotal: 0, bankNotice: false, oneTransfer: true, oldestAt: '', newestAt: '' }], summary: { count: 1, total: 3000, onHoldTotal: 0 }, truncated: false }
      : { group: { id: 'c1', name: 'Delhivery', destination: 'HDFC XXXX3456', total: 3000, oneTransfer: true, requests: [req('a', 850), req('b', 1200), req('c', 950)] } }));
    wrap(<CourierPayQueue canPay />);
  };

  it('ticks all three and pays ₹3,000 with a click key; a retry of the same click sends the same key', async () => {
    setup();
    expect(await screen.findByText(/1 courier partner · /)).toHaveTextContent('₹3,000 to pay');
    fireEvent.click(screen.getByRole('button', { name: /Delhivery/ }));
    fireEvent.click(await screen.findByLabelText('Tick all'));
    expect(screen.getAllByText('Courier charges')).toHaveLength(3);
    fireEvent.change(screen.getByLabelText(/Reference/), { target: { value: 'UTR3000' } });
    // First try: the answer is lost (network), so the admin clicks again.
    fireEvent.change(screen.getByLabelText('Why the amount was checked by hand'), { target: { value: 'Checked in the bank app' } }); // no screenshot read: a reason (PayProofCheck)
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ message: 'Network error' }) });
    fireEvent.click(screen.getByRole('button', { name: /Record payment of ₹3,000/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network error');
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ count: 3, total: 3000, replayed: true }) });
    fireEvent.click(screen.getByRole('button', { name: /Record payment of ₹3,000/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [first, second] = fetchMock.mock.calls.map((c) => c[1].body as FormData);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/payment-requests/pay-batch');
    expect(JSON.parse(first.get('ids') as string)).toEqual(['a', 'b', 'c']);
    expect(first.get('expectedTotal')).toBe('3000');
    expect(first.get('batchKey')).toBeTruthy();
    expect(second.get('batchKey')).toBe(first.get('batchKey'));
    expect(await screen.findByText('Recorded ₹3,000 for 3 payments.')).toBeInTheDocument();
  });

  it('a different ticked set is a different click (new key)', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Delhivery/ }));
    fireEvent.click(await screen.findByLabelText('Pay PR-a'));
    fireEvent.change(screen.getByLabelText('Why the amount was checked by hand'), { target: { value: 'Checked in the bank app' } }); // no screenshot read: a reason (PayProofCheck)
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: 'Refresh' }) });
    fireEvent.click(screen.getByRole('button', { name: /Record payment/ }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByLabelText('Pay PR-b'));
    fireEvent.click(screen.getByRole('button', { name: /Record payment/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [a, b] = fetchMock.mock.calls.map((c) => (c[1].body as FormData).get('batchKey'));
    expect(a).not.toBe(b);
  });

  it('nothing approved: says so', async () => {
    get.mockResolvedValue({ groups: [], summary: { count: 0, total: 0, onHoldTotal: 0 }, truncated: false });
    wrap(<CourierPayQueue canPay />);
    expect(await screen.findByText('No approved courier payments to pay.')).toBeInTheDocument();
  });
});
