import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ClaimForm from './ClaimForm';
import ClaimList from './ClaimList';
import { newClaimId, type ClaimOrder, type ClaimOrderOption, type OrderClaim } from '@/lib/orderClaims';

const matchMutate = jest.fn();
const sendMutate = jest.fn();
const decideMutate = jest.fn();
let claims: OrderClaim[] = [];
let options: ClaimOrderOption[] = [];
const searches: string[] = [];

jest.mock('@/hooks/queries/useOrderClaims', () => ({
  useMatchOrder: () => ({ mutateAsync: matchMutate, isPending: false }),
  useSubmitOrderClaim: () => ({ mutateAsync: sendMutate, isPending: false }),
  useDecideOrderClaim: () => ({ mutateAsync: decideMutate, isPending: false }),
  useOrderClaims: () => ({ data: { pages: [{ claims, nextCursor: null, waitingCount: claims.length }] } }),
  useClaimOrders: (_id: string, search: string) => { searches.push(search); return { data: options, isPending: false, refetch: jest.fn() }; },
}));

// Whether the order opens depends on who is signed in (EntityLink's own tests); here only that it is offered.
jest.mock('@/components/ui/EntityLink', () => ({ __esModule: true, default: ({ value }: { value: string }) => <span role="link">{value}</span> }));

const order = (over: Partial<ClaimOrder> = {}): ClaimOrder => ({
  id: 'o1', orderNumber: '#1A2B3C4D', date: '2026-12-28T06:00:00Z', totalAmount: 40000, status: 'processing', paymentStatus: 'paid',
  customer: 'Ravi', city: 'Kochi, Kerala', items: ['Roof rack'], block: null, ...over,
});
const option = (over: Partial<ClaimOrderOption> = {}): ClaimOrderOption => ({ ...order(), phoneMatches: true, estimate: { points: 864.41, paymentChecked: true }, ...over });
const claim = (over: Partial<OrderClaim> = {}): OrderClaim => ({
  id: 'c1', status: 'waiting', submittedBy: { id: 'u1', name: 'Nevin' }, customerName: 'Ravi', customerPhone: '9812345678', customerEmail: '',
  orderRef: '1A2B3C4D', note: '', reason: '', decidedByName: '', decidedAt: null, createdAt: '2026-12-29T06:00:00Z', order: order(), points: null, movedTo: null, ...over,
});

beforeEach(() => { matchMutate.mockReset(); sendMutate.mockReset(); decideMutate.mockReset(); claims = []; options = []; searches.length = 0; });

test('claim ids are 24 characters, time first, and never repeat', () => {
  const a = newClaimId(1798500000000);
  expect(a).toMatch(/^[a-f0-9]{24}$/);
  expect(parseInt(a.slice(0, 8), 16)).toBe(1798500000);
  expect(newClaimId(1798500000000)).not.toBe(a);
});

describe('ClaimForm', () => {
  const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));

  test('only a completely empty form is stopped; one field is enough', async () => {
    render(<ClaimForm />);
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent('at least one detail');
    expect(sendMutate).not.toHaveBeenCalled();
    sendMutate.mockResolvedValue(claim({ order: null }));
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Ravi' } });
    send();
    expect(await screen.findByRole('status')).toHaveTextContent('Sent without an order');
    expect(sendMutate.mock.calls[0][0]).toMatchObject({ customerName: 'Ravi', claimId: expect.stringMatching(/^[a-f0-9]{24}$/) });
    expect(sendMutate.mock.calls[0][0]).not.toHaveProperty('orderId');
  });

  test('a found order is sent with the claim, and dropped when the order ID changes', async () => {
    matchMutate.mockResolvedValue({ by: 'order', orders: [order()] });
    sendMutate.mockResolvedValue(claim());
    render(<ClaimForm />);
    fireEvent.change(screen.getByLabelText('Order ID'), { target: { value: '1A2B3C4D' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find the order' }));
    expect(await screen.findByRole('radio', { name: 'Order #1A2B3C4D' })).toBeChecked();
    fireEvent.change(screen.getByLabelText('Order ID'), { target: { value: 'other' } });
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Find the order' }));
    await screen.findByRole('radio');
    send();
    await waitFor(() => expect(sendMutate).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'o1' })));
  });

  test('a failed send keeps what was typed and retries as the same claim', async () => {
    sendMutate.mockRejectedValueOnce(new Error('No internet')).mockResolvedValueOnce(claim());
    render(<ClaimForm />);
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'He called' } });
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent('No internet');
    expect(screen.getByLabelText('Note')).toHaveValue('He called');
    send();
    await screen.findByRole('status');
    expect(sendMutate.mock.calls[1][0].claimId).toBe(sendMutate.mock.calls[0][0].claimId);
  });

  test('an order already mine cannot be picked', async () => {
    matchMutate.mockResolvedValue({ by: 'phone', orders: [order({ block: { code: 'yours', text: 'x' } })] });
    render(<ClaimForm />);
    fireEvent.change(screen.getByLabelText('Customer phone'), { target: { value: '9812345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find the order' }));
    expect(await screen.findByRole('radio')).toBeDisabled();
    expect(screen.getByText('This order is already credited to you.')).toBeInTheDocument();
  });
});

describe('ClaimList', () => {
  test('the salesperson sees waiting, points, and the reason, with no way to decide', () => {
    claims = [claim(), claim({ id: 'c2', status: 'approved', points: 864.41, decidedByName: 'Head' }), claim({ id: 'c3', status: 'rejected', reason: 'Not his call' })];
    render(<ClaimList mode="mine" />);
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.getByText('864.41 points')).toBeInTheDocument();
    expect(screen.getByText(/Not his call/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
  });

  test('the order opens for a salesperson only once it is credited to them', () => {
    claims = [claim()];
    const { rerender } = render(<ClaimList mode="mine" />);
    expect(screen.queryByRole('link')).toBeNull();
    claims = [claim({ status: 'approved', points: 10, movedTo: 'Asha' })];
    rerender(<ClaimList mode="mine" />);
    expect(screen.queryByRole('link')).toBeNull();
    claims = [claim({ status: 'approved', points: 10 })];
    rerender(<ClaimList mode="mine" />);
    expect(screen.getByRole('link', { name: /1A2B3C4D/ })).toBeInTheDocument();
  });

  test('approve sends the order shown, and says done only after the server does', async () => {
    claims = [claim({ alsoClaimedBy: ['Asha'] })];
    options = [option()];
    decideMutate.mockResolvedValue(claim({ status: 'approved', points: 864.41 }));
    render(<ClaimList mode="queue" />);
    expect(screen.getByText('Also claimed by Asha.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Gives 864.41 points')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve for #1A2B3C4D' }));
    expect(await screen.findByRole('status')).toHaveTextContent('credited to Nevin with 864.41 points');
    expect(decideMutate).toHaveBeenCalledWith({ id: 'c1', orderId: 'o1' });
  });

  test('an order that cannot be credited says why and cannot be approved; reject needs a reason', async () => {
    claims = [claim()];
    options = [option({ block: { code: 'credited', text: 'This order is already credited to Asha.' }, estimate: null })];
    decideMutate.mockRejectedValue(new Error('This claim was already decided.'));
    render(<ClaimList mode="queue" />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('This order is already credited to Asha.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why is it rejected/), { target: { value: 'Asha took the call' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already decided');
    expect(decideMutate).toHaveBeenCalledWith({ id: 'c1', reason: 'Asha took the call' });
  });

  test('several orders: a person must choose; a search looks for another', () => {
    claims = [claim({ order: null })];
    options = [option(), option({ id: 'o2', orderNumber: '#99999999' })];
    render(<ClaimList mode="queue" />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Order #99999999' }));
    expect(screen.getByRole('button', { name: 'Approve for #99999999' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Search by order ID or phone'), { target: { value: ' 9812345678 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(searches).toContain('9812345678');
  });
});
