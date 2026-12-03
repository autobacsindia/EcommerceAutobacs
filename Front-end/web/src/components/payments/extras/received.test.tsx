/**
 * Money already received outside the website: the form only when the server allows
 * it, screenshot + reason required before anything is sent, one key per form, the
 * screenshot / void controls on an entry, and the summary showing the server's totals.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OrderExtraCharges from './OrderExtraCharges';
import ExtraReceivedSummary from './ExtraReceivedSummary';
import type { ExtraCharge, OrderExtras } from './api';

const get = jest.fn();
const post = jest.fn();
const postForm = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn() } }));
jest.mock('@/components/payments/api', () => ({ __esModule: true, postForm: (...a: unknown[]) => postForm(...a) }));

const NONE = { edit: false, cancel: false, decide: false, sendLink: false, recordBank: false, refund: false, void: false };
const RECEIVED = (over: Partial<ExtraCharge> = {}): ExtraCharge => ({
  id: 'x1', orderId: 'o1', orderNumber: 'AB-016C7A73', customer: { name: 'Noufal', city: 'Kochi' }, salesPerson: '', sequence: 1,
  amount: 500, reason: 'Paid for the hardwire kit by UPI', status: 'paid', statusLabel: 'Received outside the website', requestedBy: 'Amarnath',
  requestedAt: '2026-12-03T10:00:00.000Z', decidedBy: '', decidedAt: null, decisionNote: '', paidVia: 'received_outside', paidAt: '2026-12-03T10:00:00.000Z',
  receiptNo: null, payUrl: null, payBy: null, bankTransferPending: false, refund: null,
  received: {
    on: '2026-12-03T00:00:00.000Z', reference: 'UTR123456', orderTotal: 1999, purpose: 'product', purposeLabel: 'Product price',
    gstRate: 0.18, taxable: 423.73, gst: 76.27, proof: [{ id: 'f1', name: 'upi.png', contentType: 'image/png' }],
  },
  voided: null, can: NONE, ...over,
});
const TOTALS = { original: 1999, extrasPaid: 0, extrasRefunded: 0, extrasRefundDue: 0, extrasWaiting: 0, finalAmount: 1999 };
const serve = (over: Partial<OrderExtras> = {}) => get.mockResolvedValue({ extras: [], totals: TOTALS, canAdd: false, canRecordReceived: false, ...over });
const show = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { get.mockReset(); post.mockReset(); postForm.mockReset(); });

describe('Record money already received', () => {
  it('no button unless the server says this person may record it', async () => {
    serve({ extras: [RECEIVED()], totals: { ...TOTALS, extrasPaid: 500, finalAmount: 2499 } });
    show(<OrderExtraCharges orderId="o1" />);
    await screen.findByText('Paid for the hardwire kit by UPI');
    expect(screen.queryByRole('button', { name: /money already received/i })).toBeNull();
    expect(screen.getByText(/Original/)).toHaveTextContent('₹2,499');
  });

  it('needs a screenshot before anything is sent; then sends one form with one key', async () => {
    serve({ canRecordReceived: true });
    postForm.mockResolvedValue({ success: true });
    show(<OrderExtraCharges orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /money already received/i }));
    fireEvent.change(screen.getByLabelText(/Amount received/), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Paid for the hardwire kit by UPI' } });
    const form = screen.getByRole('form', { name: /money already received/i });
    fireEvent.submit(form);
    expect(await screen.findByRole('alert')).toHaveTextContent(/what this payment was for/);
    fireEvent.click(screen.getByRole('radio', { name: /Product price/ }));
    fireEvent.submit(form);
    expect(await screen.findByRole('alert')).toHaveTextContent(/screenshot/);
    expect(postForm).not.toHaveBeenCalled();

    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'upi.png', { type: 'image/png' });
    const picker = form.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [file] } });
    await screen.findByText('upi.png');
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(postForm).toHaveBeenCalled());
    const [url, body] = postForm.mock.calls[0] as [string, FormData];
    expect(url).toBe('/staff/orders/o1/extra-received');
    expect(body.get('amount')).toBe('500');
    expect(body.get('purpose')).toBe('product');
    expect(body.get('reason')).toBe('Paid for the hardwire kit by UPI');
    expect(body.get('proof')).toBeTruthy();
    const keys = postForm.mock.calls.map(([, f]) => (f as FormData).get('clientKey'));
    expect(new Set(keys).size).toBe(1);
  });
});

describe('A received entry', () => {
  it('shows who added it, the UTR and the screenshot link; no void without permission', async () => {
    serve({ extras: [RECEIVED()] });
    show(<OrderExtraCharges orderId="o1" />);
    expect(await screen.findByText(/Added by Amarnath/)).toHaveTextContent('UTR UTR123456');
    expect(screen.getByText(/^Product price/)).toHaveTextContent('₹423.73 + GST 18% ₹76.27');
    expect(screen.getByRole('link', { name: /View screenshot/ })).toHaveAttribute('href', '/api/v1/staff/extra-charges/x1/proof/f1');
    expect(screen.queryByRole('button', { name: /Void/ })).toBeNull();
  });

  it('the admin voids it with a reason', async () => {
    serve({ extras: [RECEIVED({ can: { ...NONE, void: true } })] });
    post.mockResolvedValue({ success: true });
    show(<OrderExtraCharges orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Void \(entry was wrong\)/ }));
    const submit = screen.getByRole('button', { name: /no longer counts/ });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why this entry is wrong/), { target: { value: 'Typed the wrong amount' } });
    fireEvent.click(submit);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/extra-charges/x1/void', { reason: 'Typed the wrong amount' }));
  });

  it('a delivery charge says no GST, and the order card shows the GST with extras from the server', async () => {
    serve({
      extras: [RECEIVED({ id: 'x2', received: { ...RECEIVED().received!, purpose: 'delivery', purposeLabel: 'Delivery charge', gstRate: 0, taxable: 100, gst: 0 } }), RECEIVED()],
      totals: { ...TOTALS, extrasPaid: 600, finalAmount: 2599, gst: { original: 304.93, extras: 76.27, total: 381.2 } },
    });
    show(<OrderExtraCharges orderId="o1" />);
    expect(await screen.findByText(/^Delivery charge/)).toHaveTextContent('no GST');
    expect(screen.getByText(/GST included/)).toHaveTextContent('₹381.2');
  });

  it('a voided entry says so', async () => {
    serve({ extras: [RECEIVED({ status: 'voided', statusLabel: 'Voided — entry was wrong', voided: { by: 'Admin', at: '2026-12-03T11:00:00.000Z', reason: 'Duplicate' } })] });
    show(<OrderExtraCharges orderId="o1" />);
    expect(await screen.findByText(/Voided by Admin/)).toHaveTextContent('Duplicate');
  });
});

describe('ExtraReceivedSummary', () => {
  const row = (id: string, over: Partial<ExtraCharge> & { counted?: boolean } = {}) => ({ ...RECEIVED({ id }), originalTotal: 1999, newTotal: 2499, counted: true, ...over });

  it('shows the server totals and the rows, and loads more by cursor', async () => {
    get.mockResolvedValueOnce({
      entries: [row('a'), row('b', { counted: false, status: 'voided', statusLabel: 'Voided — entry was wrong' })],
      nextCursor: 'cur1', totals: { entries: 1, orders: 1, originalTotal: 1999, extraReceived: 500, extraGst: 76.27, newTotal: 2499 },
    });
    get.mockResolvedValueOnce({ entries: [row('c')], nextCursor: null, totals: null });
    show(<ExtraReceivedSummary />);
    const totals = await screen.findByLabelText('Totals');
    expect(totals).toHaveTextContent('Extra received₹500');
    expect(totals).toHaveTextContent('New total₹2,499');
    expect(totals).toHaveTextContent('GST in extras₹76.27');
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('Voided — entry was wrong')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(4));
    expect(get).toHaveBeenLastCalledWith('/staff/extra-received?cursor=cur1');
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('says so when there is nothing', async () => {
    get.mockResolvedValue({ entries: [], nextCursor: null, totals: { entries: 0, orders: 0, originalTotal: 0, extraReceived: 0, extraGst: 0, newTotal: 0 } });
    show(<ExtraReceivedSummary />);
    expect(await screen.findByText(/No extra payments recorded yet/)).toBeInTheDocument();
  });
});
