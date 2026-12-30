/**
 * Money messages. What must hold:
 *   - shown only after the server answers; a refusal shows the error and no success;
 *   - written from the server's answer (an approval that also closes it as paid says so);
 *   - it stays when the row it came from leaves the list; two clicks make one message;
 *   - no UTR, account number or UPI ID in any of them.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast, { Toaster } from 'react-hot-toast';
import { SupplierChangeApprovalsList, PaymentApprovalsList } from './ApprovalsInbox';
import BankTransfersList from './BankTransfersList';
import SalesTypeApprove from './payLater/SalesTypeApprove';
import ExtraChargeCard from './extras/ExtraChargeCard';
import { creditActionMessage, extraMessage, paymentActionMessage, transferMessage, type ExtraAction, type PaymentAction } from './actionMessages';
import apiClient from '@/lib/api-client';
import type { PaymentRequest } from './api';
import type { CreditEntry } from './credit';
import type { ExtraCharge } from './extras/api';

jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('./slipReaderStatus', () => ({ slipReaderEnabled: () => Promise.resolve(false), resetSlipReaderForTests: () => {} }));
jest.mock('./PaymentRequestDetail', () => ({ __esModule: true, default: () => null }));
const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn() } }));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}<Toaster /></QueryClientProvider>,
);
/** The messages on screen (other screens have their own role="status" lines). */
const messages = () => screen.queryAllByRole('button', { name: 'Close message' }).map((b) => b.parentElement as HTMLElement);

const request = {
  id: 'r9', number: 'PR-0128', kind: 'supplier', status: 'submitted', statusLabel: 'Waiting', team: 'procurement', teamLabel: 'Procurement',
  requestedBy: 'Asha', amount: 4280, currency: 'INR', category: 'supplier', description: '',
  payee: { name: 'India Motor Stores', method: 'bank', accountNumber: '50100123456789', upiId: 'shop@okaxis' },
  order: { id: 'o1', number: '#C96938BD' }, itemNames: [], createdAt: '2026-11-20T05:00:00Z',
  can: { approve: true, decline: true, pay: false, hold: false, cancel: false },
} as unknown as PaymentRequest;
const transfer = {
  id: 't1', orderId: 'o1', orderNumber: '#AB12CD34', customer: { name: 'Test Customer', city: 'Kochi' }, salesPerson: 'Asha',
  amount: 52000, reference: 'UTR123456789', paidOn: '2026-10-20T00:00:00.000Z', note: '', status: 'pending' as const,
  statusLabel: 'Waiting', recordedBy: 'Asha', recordedAt: '2026-10-20T10:00:00.000Z', reviewedBy: '', reviewedAt: null, reviewNote: '', files: [],
  can: { confirm: true, reject: true },
};
const extra = {
  id: 'x1', orderId: 'o1', orderNumber: '#AB12CD34', customer: { name: 'Test Customer', city: '' }, salesPerson: 'Asha', sequence: 1, amount: 500,
  reason: 'Larger screen', status: 'paid', statusLabel: 'Refund due', requestedBy: 'Asha', requestedAt: '2026-12-01T00:00:00Z', decidedBy: '', decidedAt: null,
  decisionNote: '', paidVia: 'razorpay', paidAt: '2026-12-02T00:00:00Z', receiptNo: 1, payUrl: null, payBy: null, bankTransferPending: false,
  refund: null, can: { edit: false, cancel: false, decide: false, sendLink: false, recordBank: false, refund: true },
} as ExtraCharge;

beforeEach(() => { act(() => toast.remove()); get.mockReset(); post.mockReset(); });
afterEach(() => jest.restoreAllMocks());

describe('approving a payment', () => {
  const listOnce = () => get.mockResolvedValueOnce({ requests: [request], nextCursor: null }).mockResolvedValue({ requests: [], nextCursor: null });

  it('waits for the server, then says what happened and who is next, after the row has gone', async () => {
    listOnce();
    let answer: (v: unknown) => void = () => {};
    post.mockReturnValue(new Promise((r) => { answer = r; }));
    wrap(<PaymentApprovalsList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(messages()).toHaveLength(0);
    await act(async () => answer({ request: { ...request, status: 'approved' } }));
    expect(await screen.findByText('Nothing waiting.')).toBeInTheDocument();
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toHaveTextContent('PR-0128 approvedSupplier payment of ₹4,280 to India Motor Stores for order #C96938BD.Next: the admin pays it and records the payment.');
  });

  it('a refusal shows the error and no success; trying again then shows one message', async () => {
    listOnce();
    post.mockRejectedValueOnce(new Error('Edited since')).mockResolvedValue({ request: { ...request, status: 'approved' } });
    wrap(<PaymentApprovalsList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(messages()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(messages()).toHaveLength(1));
  });
});

it('a rejected supplier change repeats the reason and says who acts', async () => {
  const change = {
    orderId: 'o1', orderNumber: '#C96938BD', itemId: 'i1', itemName: 'Jerry Can', partId: 'p1', what: '', from: 'Old Shop', to: 'New Shop',
    reason: '', changedByName: 'Asha', changedAt: null, can: { review: true },
  };
  get.mockResolvedValue({ changes: [change], nextAfter: null });
  post.mockResolvedValue({});
  jest.spyOn(window, 'prompt').mockReturnValue('Ask the old shop first');
  wrap(<SupplierChangeApprovalsList />);
  fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
  await waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0]).toHaveTextContent(/rejected on order #C96938BD.*Old Shop to New Shop.*“Ask the old shop first”.*Next: procurement/);
});

describe('bank transfers', () => {
  beforeEach(() => {
    get.mockImplementation((url: string) => Promise.resolve(url.includes('filter-options') ? { sellers: [] } : { transfers: [transfer], nextCursor: null }));
    jest.spyOn(window, 'confirm').mockReturnValue(true);
  });

  it('confirming twice makes one message, without the UTR', async () => {
    post.mockResolvedValue({ transfer: { ...transfer, status: 'confirmed' } });
    wrap(<BankTransfersList />);
    const button = await screen.findByRole('button', { name: /Money is in the bank/ });
    fireEvent.click(button);
    await waitFor(() => expect(messages()).toHaveLength(1));
    fireEvent.click(button);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toHaveTextContent(/Bank transfer confirmed for #AB12CD34₹52,000 from Test Customer\. The order is now paid\./);
    expect(messages()[0]).not.toHaveTextContent('UTR123456789');
  });

  it('a refused confirmation never says it was confirmed', async () => {
    post.mockRejectedValue(new Error('no'));
    wrap(<BankTransfersList />);
    fireEvent.click(await screen.findByRole('button', { name: /Money is in the bank/ }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(messages()).toHaveLength(0);
  });
});

it('an edited transfer shows the amount the server saved, not the old one', async () => {
  get.mockImplementation((url: string) => Promise.resolve(url.includes('filter-options') ? { sellers: [] } : { transfers: [{ ...transfer, can: { confirm: false, reject: false, edit: true } }], nextCursor: null }));
  jest.spyOn(apiClient, 'put').mockResolvedValue({ transfer: { ...transfer, amount: 50000 } });
  wrap(<BankTransfersList />);
  fireEvent.click(await screen.findByRole('button', { name: /^Edit/ }));
  const reason = screen.queryByLabelText(/reason|why/i);
  if (reason) fireEvent.change(reason, { target: { value: 'Typed wrong' } });
  fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
  await waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0]).toHaveTextContent('₹50,000');
});

it('a Razorpay refund still on its way is not called complete', async () => {
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  post.mockResolvedValue({ extra: { ...extra, refund: { status: 'processing' } } });
  wrap(<ul><ExtraChargeCard extra={extra} /></ul>);
  fireEvent.click(screen.getByRole('button', { name: 'Refund by Razorpay' }));
  await waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0]).toHaveTextContent(/Refund sent to Razorpay on order #AB12CD34/);
  expect(messages()[0]).not.toHaveTextContent(/refund is complete/i);
});

it('approving B2B names the order from the server and survives an answer without one', async () => {
  post.mockResolvedValueOnce({ order: { orderNumber: '#AB12CD34', amount: 9000, customer: { name: 'Test Customer' }, paymentStatus: 'pending', salesType: { label: 'B2B' } } }).mockResolvedValueOnce({});
  wrap(<SalesTypeApprove orderId="o1" label="B2B" />);
  const approve = async () => {
    fireEvent.change(screen.getByLabelText('Note (accounts)'), { target: { value: 'GSTIN checked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve as B2B' }));
  };
  await approve();
  await waitFor(() => expect(messages()[0]).toHaveTextContent('Order #AB12CD34 approved as B2BTest Customer, ₹9,000.'));
  await approve();
  await waitFor(() => expect(within(messages()[0]).getByText('Order approved as B2B')).toBeInTheDocument());
});

describe('the wording', () => {
  const text = (m: { title: string; detail?: string; next?: string }) => [m.title, m.detail, m.next].filter(Boolean).join(' | ');

  it('an approval that closed the request as paid says nobody pays it', () => {
    expect(text(paymentActionMessage('approve', { ...request, status: 'paid' }))).toMatch(/closed as paid.*No money needs to be sent/);
    expect(text(paymentActionMessage('approve', { ...request, status: 'paid', paidAlready: { method: 'upi', on: null, reference: '' } }))).toMatch(/already paid/);
  });

  it('whoever may pay it is told to pay it', () => {
    expect(paymentActionMessage('approve', { ...request, status: 'approved', can: { ...request.can, pay: true } }).next).toMatch(/Record payment/);
  });

  it('every message names its record and never carries bank details', () => {
    const credit = { id: 'e1', kindLabel: 'Supplier paid back', amountText: '₹1,000', supplier: { id: 's', name: 'Old Shop' }, order: null, reference: 'UTR998877' } as unknown as CreditEntry;
    const x = { ...extra, received: { reference: 'UTR998877' } } as unknown as ExtraCharge;
    const all = [
      ...(['approve', 'decline', 'hold', 'release', 'cancel', 'pay'] as PaymentAction[]).map((a) => [paymentActionMessage(a, request, 'why'), 'PR-0128'] as const),
      ...(['confirm', 'reject', 'edit', 'withdraw'] as const).map((a) => [transferMessage(a, transfer, 'why'), '#AB12CD34'] as const),
      ...(['approve', 'decline', 'cancel'] as const).map((a) => [creditActionMessage(a, credit, 'why'), 'Old Shop'] as const),
      ...(['approve', 'reject', 'payment-link', 'bank-transfer', 'cancel', 'refund', 'edit', 'price-change', 'void', 'received', 'received-edit'] as ExtraAction[])
        .map((a) => [extraMessage(a, x, 'why'), '#AB12CD34'] as const),
    ];
    for (const [m, record] of all) {
      expect(m.title).toContain(record);
      expect(text(m)).not.toMatch(/UTR\d|50100123456789|okaxis|undefined|null/);
    }
  });
});
