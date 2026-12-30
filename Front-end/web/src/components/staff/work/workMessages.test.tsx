/** The team order screen's messages: the server's outcome, never an assumed one. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast, { Toaster } from 'react-hot-toast';
import WorkOrderPanel from './WorkOrderPanel';
import { dispatchedMessage, etaMessage, parcelEditedMessage, supplierPartMessage, workActionMessage } from './workMessages';
import type { WorkOrder } from './types';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('@/components/installerRequests/OrderInstallerCard', () => ({ __esModule: true, default: () => null }));

const line = {
  itemId: 'i1', name: 'Snorkel', variantLabel: null, quantity: 1, price: 6000, stage: 'accounts_approval', stageLabel: 'Refund', stock: 'out_of_stock',
  supplierName: '', paymentInitiatedAt: null, refundRequestedAt: 'x', accountsApprovedAt: null, unshipped: 1, actions: ['approve', 'reject'],
};
const order = (over: object = {}) => ({
  id: 'o1', orderNumber: 'ORD1', createdAt: '2026-10-06T05:00:00Z', enteredAt: '2026-10-06T05:00:00Z', status: 'processing', paymentStatus: 'paid',
  totalAmount: 6000, source: 'website', soldBy: 'Website', customer: { name: 'Test Customer', email: '', phone: '' }, city: 'Kochi', summary: '', needs: [],
  inWorkflow: true, owesGoodie: false, shippingAddress: null, payment: null, lines: [line], parcels: [], cancellations: [], history: [],
  canShip: false, canDispatchOwn: false, canContactCustomer: false, ...over,
}) as unknown as WorkOrder;
const refund = (refundStatus: string, refundFailure = '') => ({
  id: 'c1', items: [{ name: 'Snorkel', quantity: 1 }], reason: '', cancelledAt: null, refundStatus, refundAmount: 6000, refundFailure, canSendRefund: refundStatus === 'failed',
});
const parcel = { id: 'p1', sequence: 2, status: 'shipped', courier: 'VRL', trackingNumber: 'AWB1', items: [{ name: 'Snorkel', quantity: 1 }] };
const all = (m: { title: string; detail?: string; next?: string } | null) => [m?.title, m?.detail, m?.next].filter(Boolean).join(' | ');
const messages = () => screen.queryAllByRole('button', { name: 'Close message' }).map((b) => b.parentElement as HTMLElement);

describe('on the screen', () => {
  const approve = async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WorkOrderPanel orderId="o1" /><Toaster /></QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Approve refund' }));
  };
  beforeEach(() => {
    act(() => toast.remove()); post.mockReset();
    get.mockImplementation((url: string) => Promise.resolve(url === '/staff/work/orders/o1' ? { order: order() } : {}));
    jest.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => jest.restoreAllMocks());

  it('a refund approved but refused by Razorpay never reads as sent', async () => {
    post.mockResolvedValue({ order: order({ cancellations: [refund('failed', 'Not enough balance')] }) });
    await approve();
    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toHaveTextContent(/the money has not gone out for order ORD1.*₹6,000 for Snorkel\. Not enough balance\.Next: .*send it again/);
    expect(messages()[0]).not.toHaveTextContent(/refund sent/i);
  });

  it('a refund on its way says so', async () => {
    post.mockResolvedValue({ order: order({ cancellations: [refund('processing')] }) });
    await approve();
    await waitFor(() => expect(messages()[0]).toHaveTextContent('Refund sent to Razorpay for order ORD1₹6,000 for Snorkel.'));
  });

  it('a server refusal shows the error and no message', async () => {
    post.mockRejectedValue(new Error('no'));
    await approve();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(messages()).toHaveLength(0);
  });
});

describe('the wording', () => {
  it('names the order in every message and never prints a missing value', () => {
    const o = order({ parcels: [parcel], cancellations: [refund('completed')] });
    const acts: [string, Record<string, unknown>][] = [
      ['/lines/i1/stock', { stock: 'in_stock' }], ['/lines/i1/stock', { stock: 'own_stock' }], ['/lines/i1/stock', { stock: 'out_of_stock' }],
      ['/lines/i1/undo-stock', {}], ['/lines/i1/undo-decision', {}], ['/lines/i1/decision', { decision: 'wait' }], ['/lines/i1/decision', { decision: 'refund' }],
      ['/lines/i1/refund', { approve: false, note: 'why' }], ['/lines/i1/refund', { approve: true }], ['/refunds/c1/send', {}],
      ['/refunds/c1/mark-not-refunded', { reason: 'typed wrong' }], ['/parcels/p1/steps', { status: 'out_for_delivery' }],
      ['/delivered', { shipmentId: 'p1' }], ['/undo-delivered', { shipmentId: 'p1' }],
    ];
    const texts = [
      ...acts.map(([path, body]) => all(workActionMessage(path, body, order(), o))),
      all(dispatchedMessage(order(), o)), all(parcelEditedMessage(o, 'p1')), all(etaMessage(o, 'p1', '2026-10-30', '2026-10-28')),
      ...['', '/x/change', '/x/review', '/x/remove', '/x'].map((p) => all(supplierPartMessage(p, { supplierName: 'New Shop', note: 'n' }, o, 'i1', 'Snorkel'))),
    ];
    for (const t of texts) { expect(t).toContain('ORD1'); expect(t).not.toMatch(/undefined|null|NaN/); }
  });

  it('a step the customer is not messaged about does not claim it', () => {
    const o = order({ parcels: [parcel] });
    expect(all(workActionMessage('/parcels/p1/steps', { status: 'in_transit' }, o, o))).not.toMatch(/gets a message/);
    expect(all(workActionMessage('/parcels/p1/steps', { status: 'delivery_failed' }, o, o))).toMatch(/gets a message/);
  });

  it('a dispatch names the new parcel, not an older one', () => {
    const older = { ...parcel, id: 'p0', sequence: 1, courier: 'DTDC' };
    expect(all(dispatchedMessage(order({ parcels: [older] }), order({ parcels: [older, parcel] })))).toMatch(/Parcel 2 dispatched for order ORD1 \| Snorkel × 1\. VRL, tracking number AWB1\./);
  });
});
