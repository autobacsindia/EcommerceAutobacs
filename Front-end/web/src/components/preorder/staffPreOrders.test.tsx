/** The staff pre-orders page: buttons come only from the server, and each step sends exactly what was typed. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StaffPreOrders from './StaffPreOrders';
import type { StaffBooking } from './staffApi';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);

const ROW = (over: Partial<StaffBooking> = {}): StaffBooking => ({
  id: 'o1', bookingId: 'PB-ABCD1234', stage: 'waiting_stock', customer: { name: 'Asha', phone: '98765', city: 'Kochi' },
  product: 'Profender APEX kit', vehicle: 'Toyota Hilux High, 2025', modifications: 'None', price: 185000, token: 74000, freight: null, balance: 111000,
  confirmedAt: '2026-12-30T08:00:00Z', cancelUntil: '2026-12-30T10:00:00Z', outerDate: '2027-04-29T08:00:00Z', readyAt: null, balanceDueAt: null, payUrl: null,
  decisions: [], can: { ready: true, moreTime: false, keepToken: false }, ...over,
});
const show = (row: StaffBooking) => {
  get.mockResolvedValue({ bookings: [row], nextCursor: null });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StaffPreOrders /></QueryClientProvider>);
};
beforeEach(() => { get.mockReset(); post.mockReset().mockResolvedValue({}); addressBar.reset('/team/pre-orders'); });

it('ready to dispatch needs the freight typed, even when it is 0', async () => {
  show(ROW());
  fireEvent.click(await screen.findByRole('button', { name: 'Ready to dispatch' }));
  const go = screen.getByRole('button', { name: 'Ask for the balance' });
  expect(go).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Freight/), { target: { value: '0' } });
  fireEvent.click(go);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/pre-orders/o1/ready', { freight: '0', note: '' }));
});

it('keeping a token needs a reason and the tick, and shows the server\'s refusal', async () => {
  show(ROW({ stage: 'overdue', freight: 4500, balance: 115500, can: { ready: false, moreTime: true, keepToken: true } }));
  fireEvent.click(await screen.findByRole('button', { name: 'Close and keep token' }));
  const go = screen.getByRole('button', { name: 'Close and keep token' });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'No answer' } });
  expect(go).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  post.mockRejectedValue(new Error('The balance has just been paid. Reload the booking.'));
  fireEvent.click(go);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/staff/pre-orders/o1/keep-token', { note: 'No answer', confirm: true });
});

it('shows no buttons to someone who may only look', async () => {
  show(ROW({ stage: 'overdue', can: { ready: false, moreTime: false, keepToken: false } }));
  expect(await screen.findByText('Balance overdue')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Ready|time|token/i })).not.toBeInTheDocument();
});
