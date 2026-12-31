/** The "who is calling" card and the availability buttons. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import IncomingCallCard from './IncomingCallCard';
import AvailabilityPanel from './AvailabilityPanel';
import { availabilityLine } from './availability';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));
let ping: (e: { type: string; what?: string }) => void = () => {};
jest.mock('@/hooks/useChatStream', () => ({ useChatStream: (o: { onMessage: typeof ping }) => { ping = o.onMessage; } }));

const get = apiClient.get as jest.Mock;
const put = apiClient.put as jest.Mock;
const show = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
beforeEach(() => { get.mockReset(); put.mockReset(); });

it('asks for nothing until a call rings, then shows who it is and can be closed', async () => {
  get.mockResolvedValue({ calls: [{ id: 'c1', phone: '+919876543210', customerName: 'Ravi', startedAt: 'x', leadId: 'l1', with: 'Nevin', orders: [{ id: 'o1', ref: 'AB12', status: 'shipped' }] }] });
  show(<IncomingCallCard />);
  act(() => ping({ type: 'work', what: 'inbox' }));
  expect(get).not.toHaveBeenCalled();
  act(() => ping({ type: 'work', what: 'call' }));
  expect(await screen.findByText(/Ravi is calling/)).toBeInTheDocument();
  expect(screen.getByText('Usually with Nevin')).toBeInTheDocument();
  expect(screen.getByText('Orders: AB12 (shipped)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText(/Ravi is calling/)).not.toBeInTheDocument();
});

it('sets me busy, and a salesperson cannot change a colleague', async () => {
  const p = { userId: 'u1', name: 'Akash', head: false, me: true, status: 'available', why: '', until: null, setByName: '' };
  get.mockResolvedValue({ people: [p, { ...p, userId: 'u2', name: 'Nevin', me: false }], mine: p, canSetOthers: false });
  put.mockResolvedValue({});
  show(<AvailabilityPanel />);
  fireEvent.click(await screen.findByRole('button', { name: 'Busy 15 min' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/staff/calls/availability', { status: 'busy', minutes: 15 }));
  expect(screen.queryByRole('button', { name: /Set Nevin/ })).not.toBeInTheDocument();
  expect(availabilityLine({ status: 'offline', why: 'leave', until: null, setByName: '' })).toBe('On leave');
});
