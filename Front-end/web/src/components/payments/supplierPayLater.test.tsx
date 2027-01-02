/**
 * "Supplier ships now, we pay later": procurement releases an approved supplier payment's
 * items for dispatch; the payment stays owed and every list says so. What may be done is
 * the server's answer (canPayLater / canUndoPayLater), never worked out here.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SupplierPaymentRow } from './OrderSupplierPayments';
import PaymentRequestDetail from './PaymentRequestDetail';
import type { OrderPayment, PaymentRequest, SupplierPayLater } from './api';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn() } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const BUTTON = { name: 'Supplier ships now, we pay later' };
const LATER: SupplierPayLater = { at: '2027-01-02T06:00:00Z', byName: 'Aromal', note: 'on the phone', payBy: '2027-01-12', shipped: false };
const row = (over: Partial<OrderPayment> = {}): OrderPayment => ({
  id: 'r1', number: 'PR-0090', status: 'approved', statusLabel: 'Approved', amount: 19500, itemIds: ['i1'], itemNames: ['Throttle controller'],
  payee: 'Swastik Fabs', paidAt: null, createdAt: '2027-01-02T05:00:00Z', kind: 'supplier', ...over,
});

beforeEach(() => {
  addressBar.reset('/staff');
  get.mockReset().mockResolvedValue({});
  post.mockReset().mockResolvedValue({ request: {} });
});

describe('on the order', () => {
  it('asks once, sends the date and note, then refreshes the order', async () => {
    const onChanged = jest.fn();
    wrap(<SupplierPaymentRow r={row({ canPayLater: true })} onOpen={jest.fn()} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', BUTTON));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('form', BUTTON)).toHaveTextContent('₹19,500 (PR-0090) stays to be paid');
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: ' agreed by phone ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship now' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/payment-requests/r1/pay-later', { payBy: '', note: 'agreed by phone' });
  });

  it('no button unless the server says so; waiting for accounts says why', () => {
    const { unmount } = wrap(<SupplierPaymentRow r={row()} onOpen={jest.fn()} onChanged={jest.fn()} />);
    expect(screen.queryByRole('button', BUTTON)).not.toBeInTheDocument();
    unmount();
    wrap(<SupplierPaymentRow r={row({ status: 'submitted', payLaterNeedsApproval: true })} onOpen={jest.fn()} onChanged={jest.fn()} />);
    expect(screen.getByText(/Accounts must approve PR-0090 first/)).toBeInTheDocument();
    expect(screen.queryByRole('button', BUTTON)).not.toBeInTheDocument();
  });

  it('shows the server’s refusal and stays open', async () => {
    post.mockRejectedValue({ rawData: { message: 'This payment just changed. Refresh and look again.' } });
    wrap(<SupplierPaymentRow r={row({ canPayLater: true })} onOpen={jest.fn()} onChanged={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', BUTTON));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, ship now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This payment just changed');
  });

  it('can be taken back before dispatch; after dispatch it reads as owed, and once paid it is gone', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const ui = (r: OrderPayment) => <QueryClientProvider client={new QueryClient()}><SupplierPaymentRow r={r} onOpen={jest.fn()} onChanged={jest.fn()} /></QueryClientProvider>;
    const { rerender } = render(ui(row({ payLater: LATER, canUndoPayLater: true })));
    const note = () => screen.queryByRole('note', { name: 'Supplier ships before payment' });
    expect(note()).toHaveTextContent('Supplier ships now, we pay later · pay by 12 Jan 2027: on the phone');
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/payment-requests/r1/pay-later/undo', {}));
    rerender(ui(row({ payLater: { ...LATER, shipped: true } })));
    expect(note()).toHaveTextContent('Shipped, supplier not paid yet');
    expect(screen.queryByRole('button', { name: /Undo/ })).not.toBeInTheDocument();
    rerender(ui(row({ status: 'paid', payLater: { ...LATER, shipped: true } })));
    expect(note()).not.toBeInTheDocument();
  });
});

describe('declining a payment whose goods have shipped', () => {
  const request = (payLater: SupplierPayLater | null) => ({
    id: 'r1', number: 'PR-0090', kind: 'supplier', status: 'on_hold', statusLabel: 'On hold', team: 'procurement', teamLabel: 'Procurement',
    requestedBy: 'Aromal', amount: 19500, category: 'supplier', description: '', payee: { name: 'Swastik Fabs', method: 'bank' },
    order: { id: 'o1', number: '#AB12' }, itemNames: ['Throttle controller'], customer: null, closedBy: '', files: [], payment: null,
    decisionNote: '', hold: null, history: [], createdAt: '2027-01-02T05:00:00Z', payLater,
    can: { approve: false, decline: true, pay: false, hold: false, cancel: false },
  } as unknown as PaymentRequest);

  it('needs "we do not owe them", and sends it', async () => {
    get.mockResolvedValue({ request: request({ ...LATER, shipped: true }) });
    post.mockResolvedValue({ request: request(null) });
    wrap(<PaymentRequestDetail id="r1" onClose={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    fireEvent.change(screen.getByLabelText(/Why is it declined/), { target: { value: 'Waived' } });
    expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I confirm we do not owe them/));
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/payment-requests/r1/decline', { note: 'Waived', notOwed: true }));
  });

  it('an ordinary decline is unchanged', async () => {
    get.mockResolvedValue({ request: request(null) });
    post.mockResolvedValue({ request: request(null) });
    wrap(<PaymentRequestDetail id="r1" onClose={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(screen.queryByLabelText(/do not owe/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Why is it declined/), { target: { value: 'No' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/payment-requests/r1/decline', { note: 'No' }));
  });
});
