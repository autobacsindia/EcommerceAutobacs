/** One hook runs every return step, so one message per step, from the server's answer. */
import { act, renderHook, screen, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast, { Toaster } from 'react-hot-toast';
import { returnActionMessage } from './returnMessages';
import { useReturnAction } from './useReturnAction';
import type { ReturnDetail } from './types';

const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { post: (...a: unknown[]) => post(...a) } }));

const ret = (over: object = {}) => ({
  id: 'r1', ref: '1B7484BC', orderNumber: 'ORD1', items: [{ name: 'Snorkel' }], status: 'approved', destination: 'warehouse', supplierName: null,
  pickupAttempts: 1, supplierClaims: [], ...over,
}) as unknown as ReturnDetail;
const all = (path: string, body: object, r = ret()) => {
  const m = returnActionMessage(path, body as Record<string, unknown>, r);
  return [m?.title, m?.detail, m?.next].filter(Boolean).join(' | ');
};

it('names who acts next, by where the item goes', () => {
  expect(all('/review', { decision: 'approve' })).toMatch(/Return 1B7484BC approved \| Snorkel, order ORD1\. It goes to our warehouse\..*operations books the pickup/);
  expect(all('/review', { decision: 'approve' }, ret({ destination: 'supplier', supplierName: 'Old Shop' }))).toMatch(/straight to Old Shop.*procurement arranges/);
});

it('the second failed pickup says the return is cancelled, the first does not', () => {
  expect(all('/pickup-failed', { note: 'Not home' })).toMatch(/Failed pickup recorded.*“Not home”.*A second failure cancels/);
  expect(all('/pickup-failed', { note: 'Not home' }, ret({ status: 'cancelled', pickupAttempts: 2 }))).toMatch(/cancelled after 2 failed pickups/);
});

it('passing inspection does not say the customer was paid', () => {
  expect(all('/inspection', { passed: true, notes: 'ok' })).toMatch(/has not been paid yet.*accounts sends the refund/);
  expect(all('/inspection', { passed: false, notes: 'broken', failAction: 'hold' })).toMatch(/There is no refund.*held for 30 days/);
});

it('every step names the return and never carries a UTR or a missing value', () => {
  const claim = { _id: 'c1', supplierName: 'Old Shop', settlement: { kind: 'refund', amountPaise: 50000 } };
  const r = ret({ supplierClaims: [claim] });
  const steps: [string, object][] = [
    ['/review', { decision: 'reject', rejectionReason: 'Used' }], ['/pickup', { provider: 'VRL', trackingNumber: 'A1' }], ['/dropped-at-store', {}], ['/received', {}],
    ['/supplier-check', { passed: false, notes: '<p>Bent</p>' }], ['/claims', { supplierName: 'Old Shop' }], ['/claims/c1/answer', { accepted: true }],
    ['/claims/c1/answer', { accepted: false, note: 'Old stock' }], ['/claims/c1/ship-back', { courier: 'VRL', trackingNumber: 'A1' }],
    ['/claims/c1/settlement', { kind: 'refund' }], ['/claims/c1/received', { method: 'bank', utr: 'UTR998877' }],
  ];
  for (const [path, body] of steps) {
    expect(all(path, body, r)).toContain('1B7484BC');
    expect(all(path, body, r)).not.toMatch(/UTR|undefined|null|<p>/);
  }
});

describe('the hook', () => {
  const setup = () => {
    act(() => toast.remove()); post.mockReset(); render(<Toaster />);
    const client = new QueryClient();
    return renderHook(() => useReturnAction('r1'), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  };
  const shown = () => screen.queryAllByRole('button', { name: 'Close message' });

  it('shows one message after the server answers, also when pressed twice', async () => {
    const { result } = setup();
    post.mockResolvedValue({ success: true, return: ret({ status: 'received' }) });
    await act(async () => { await result.current.mutateAsync({ path: '/received' }); });
    await act(async () => { await result.current.mutateAsync({ path: '/received' }); });
    await waitFor(() => expect(shown()).toHaveLength(1));
  });

  it('shows none when the server refuses', async () => {
    const { result } = setup();
    post.mockRejectedValue(new Error('already moved on'));
    await act(async () => { await result.current.mutateAsync({ path: '/received' }).catch(() => {}); });
    expect(shown()).toHaveLength(0);
  });
});
