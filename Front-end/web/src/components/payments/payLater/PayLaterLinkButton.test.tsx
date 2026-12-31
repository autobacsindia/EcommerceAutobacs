import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import PayLaterLinkButton from './PayLaterLinkButton';
import type { PayLaterState } from './api';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }));
const post = apiClient.post as jest.Mock;

const state = (over: Partial<PayLaterState> = {}): PayLaterState => ({
  label: 'Shipped – payment due', due: true, approvedAt: '2026-12-23T07:07:00Z', approvedBy: 'Acc', reason: 'Regular',
  dispatchedAt: '2026-12-24T06:19:00Z', dueAt: '2026-12-27T06:19:00Z', overdueDays: 0, linkSentAt: null,
  payUrl: null, payUrlExpiresAt: null, linkBlocked: null, reminders: 0, ...over,
});
const show = (s: PayLaterState, waiting = false) => render(
  <QueryClientProvider client={new QueryClient()}><PayLaterLinkButton orderId="o1" state={s} bankTransferPending={waiting} /></QueryClientProvider>,
);
beforeEach(() => { post.mockReset(); });

it('makes a link only when pressed', async () => {
  post.mockResolvedValue({ success: true });
  show(state());
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Make payment link' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/orders/o1/pay-later/link', {}));
});

it('asks before replacing a link that still works', () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  show(state({ payUrl: 'https://rzp.io/i/x' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make a new payment link' }));
  expect(confirm).toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  confirm.mockRestore();
});

it.each([
  ['not sent yet', state({ dispatchedAt: null }), false], ['paid', state({ due: false }), false],
  ['part cancelled', state({ linkBlocked: 'part_cancelled' }), false], ['transfer waiting', state(), true],
])('no button: %s', (_n, s, waiting) => {
  show(s, waiting);
  expect(screen.queryByRole('button')).toBeNull();
});

it('shows why it could not be made', async () => {
  post.mockRejectedValue(new Error('x'));
  show(state());
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});
