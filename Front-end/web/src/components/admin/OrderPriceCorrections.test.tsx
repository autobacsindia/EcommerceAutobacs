/**
 * The admin form for money sent back on a live order. It only sends requests: what may
 * be corrected and by how much, and who may approve or pay, all come from the server.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OrderPriceCorrections, { type PriceCorrectionsView, type PriceCorrectionRow } from './OrderPriceCorrections';
import apiClient from '@/lib/api';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));

const BASE = '/staff/orders/o1/price-corrections';
const row = (over: Partial<PriceCorrectionRow> = {}): PriceCorrectionRow => ({
  id: 'c1', sequence: 1, lineId: null, lineName: 'Delivery fees', deliveryFee: true, amount: 1665.25,
  reason: 'delivery_fee', reasonLabel: 'Delivery fee refunded', note: 'Fee waived', status: 'approved',
  raisedByName: 'Asha', raisedAt: '2026-12-10T06:00:00.000Z', decidedByName: 'Admin', decisionNote: '',
  payout: null, creditNoteNo: '', cancelReason: '',
  can: { approve: false, reject: false, pay: true, cancel: true },
  ...over,
});
const view = (over: Partial<PriceCorrectionsView> = {}): PriceCorrectionsView => ({
  corrections: [],
  lines: [{ lineId: 'l1', name: 'LED Pod Light', units: 1, paid: 32500, maxCorrection: 32500 }],
  deliveryFees: { charged: 1665.25, maxCorrection: 1665.25 },
  summary: { orderTotal: 34165.25, sentBack: 0, toSend: 0, stillRefundable: 34165.25 },
  reasons: [{ value: 'missed_offer', label: 'Offer not applied' }, { value: 'other', label: 'Other' }],
  payoutMethods: [{ value: 'bank_transfer', label: 'bank transfer' }, { value: 'razorpay', label: 'Razorpay refund' }],
  canRaise: true,
  canRaiseFees: true,
  ...over,
});

function renderIt(onChanged = jest.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><OrderPriceCorrections orderId="o1" onChanged={onChanged} /></QueryClientProvider>);
  return onChanged;
}

beforeEach(() => {
  jest.clearAllMocks();
  (apiClient.post as jest.Mock).mockResolvedValue({ success: true });
});

it('renders nothing for someone the server does not let see corrections', async () => {
  (apiClient.get as jest.Mock).mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
  renderIt();
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith(BASE));
  expect(screen.queryByTestId('price-corrections')).not.toBeInTheDocument();
});

it('raises a delivery fee refund with no product and one form key, the reason fixed by the server', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view());
  const onChanged = renderIt();
  fireEvent.click(await screen.findByRole('button', { name: 'Send money back' }));

  // Delivery fees are offered first, with the server's ceiling; no reason picker for fees.
  expect(screen.getByRole('combobox')).toHaveValue('delivery_fee');
  expect(screen.getByText(/up to ₹1,665.25/, { selector: 'span' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '1665.25' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Delivery fee waived' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));

  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
  const [url, body] = (apiClient.post as jest.Mock).mock.calls[0];
  expect(url).toBe(BASE);
  expect(body).toEqual({ clientKey: expect.any(String), amount: 1665.25, note: 'Delivery fee waived', reason: 'delivery_fee' });
  expect(body).not.toHaveProperty('lineId');
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
});

it('a product correction sends the line and the chosen reason', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view({ deliveryFees: { charged: 0, maxCorrection: 0 } }));
  renderIt();
  fireEvent.click(await screen.findByRole('button', { name: 'Send money back' }));
  const [target, reason] = screen.getAllByRole('combobox');
  expect(target).toHaveValue('l1');
  fireEvent.change(reason, { target: { value: 'other' } });
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '800' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Wrong price charged' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(BASE, expect.objectContaining({ lineId: 'l1', reason: 'other', amount: 800 })));
});

it('records a Razorpay payout with the refund id, only where the server allows paying', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view({ corrections: [row()] }));
  renderIt();
  expect(await screen.findByTestId('price-correction-row')).toHaveTextContent('₹1,665.25 · Delivery fee refunded · Delivery fees');
  expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument(); // can.approve false
  fireEvent.click(screen.getByRole('button', { name: 'Record payout' }));

  const form = screen.getByRole('form', { name: 'Record payout' });
  fireEvent.change(form.querySelector('select')!, { target: { value: 'razorpay' } });
  expect(screen.getByText('Razorpay refund id (rfnd_…)')).toBeInTheDocument();
  fireEvent.change(form.querySelector('input:not([type])')!, { target: { value: 'rfnd_ABC123xyz' } });
  fireEvent.submit(form);

  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(
    `${BASE}/c1/pay`, expect.objectContaining({ method: 'razorpay', reference: 'rfnd_ABC123xyz', paidAt: expect.any(String) }),
  ));
});

it('shows a paid correction with how it went back, and approve only when allowed', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view({
    canRaise: false,
    canRaiseFees: false,
    corrections: [
      row({ status: 'paid', can: { approve: false, reject: false, pay: false, cancel: false },
        payout: { method: 'razorpay', methodLabel: 'Razorpay refund', reference: 'rfnd_ABC123xyz', paidAt: '2026-12-09T00:00:00.000Z', recordedByName: 'Accounts' } }),
      row({ id: 'c2', status: 'awaiting_approval', can: { approve: true, reject: true, pay: false, cancel: true } }),
    ],
  }));
  renderIt();
  const rows = await screen.findAllByTestId('price-correction-row');
  expect(rows[0]).toHaveTextContent('Paid by Razorpay refund (ref rfnd_ABC123xyz)');
  expect(rows[0]).toHaveTextContent('Sent back');
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(`${BASE}/c2/approve`, {}));
  expect(screen.queryByRole('button', { name: 'Send money back' })).not.toBeInTheDocument();
});

it('read only (the admin order page): shows the records, no raise and no action buttons', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view({ corrections: [row({ can: { approve: true, reject: true, pay: true, cancel: true } })] }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><OrderPriceCorrections orderId="o1" readOnly /></QueryClientProvider>);
  expect(await screen.findByTestId('price-correction-row')).toHaveTextContent('Delivery fee refunded');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('admin as checker (read only + decide): approve and reject where allowed, never raise, pay or cancel', async () => {
  // Raised by the one Accounts person, who may not approve their own: the admin is the checker.
  (apiClient.get as jest.Mock).mockResolvedValue(view({
    corrections: [row({ status: 'awaiting_approval', can: { approve: true, reject: true, pay: true, cancel: true } })],
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><OrderPriceCorrections orderId="o1" readOnly decide /></QueryClientProvider>);
  await screen.findByTestId('price-correction-row');
  expect(screen.queryByRole('button', { name: 'Send money back' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Record payout' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(`${BASE}/c1/approve`, {}));
});

it('admin as checker gets no buttons where the server allows no decision', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view({
    corrections: [row({ status: 'approved', can: { approve: false, reject: false, pay: true, cancel: true } })],
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><OrderPriceCorrections orderId="o1" readOnly decide /></QueryClientProvider>);
  await screen.findByTestId('price-correction-row');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('staff who may raise only product corrections are not offered delivery fees', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue(view({ canRaiseFees: false }));
  renderIt();
  fireEvent.click(await screen.findByRole('button', { name: 'Send money back' }));
  const [target] = screen.getAllByRole('combobox');
  expect(target).toHaveValue('l1');
  expect(screen.queryByRole('option', { name: /Delivery fees/ })).not.toBeInTheDocument();
});
