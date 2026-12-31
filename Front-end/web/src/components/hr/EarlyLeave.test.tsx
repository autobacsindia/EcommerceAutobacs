/** Leave early in the HR panel: never optimistic, a rejection needs a reason, a refusal is shown in words. */
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api-types';
import EarlyLeaveInbox, { clock12, earlyLabel, EmployeeEarlyLeave } from './EarlyLeave';

const api = { earlyLeaveInbox: jest.fn(), decideEarlyLeave: jest.fn(), employeeEarlyLeave: jest.fn(), cancelEarlyLeaveAsHr: jest.fn() };
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => (api as unknown as Record<string, jest.Mock>)[k](...a) }),
}));

const req = (over: Record<string, unknown> = {}) => ({
  id: 'EL1', number: 'EL-0001', employee: 'E1', employeeName: 'Field Person', date: '2027-01-04', leaveAt: '15:30', minutesEarly: 90,
  reason: 'Doctor', status: 'pending_head', rev: 2, createdAt: '2027-01-04T05:00:00Z', ...over,
});
function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

it('words the time', () => {
  expect([clock12('15:30'), clock12('00:05'), clock12('12:00')]).toEqual(['3:30 PM', '12:05 AM', '12:00 PM']);
  expect([earlyLabel(90), earlyLabel(120), earlyLabel(45)]).toEqual(['1 h 30 min early', '2 h early', '45 min early']);
});

it('HR approves one that waits for the head; Approved shows only after the server answered', async () => {
  api.earlyLeaveInbox.mockResolvedValue({ items: [req()], nextCursor: null });
  let answer: (v: unknown) => void = () => {};
  api.decideEarlyLeave.mockReturnValue(new Promise((r) => { answer = r; }));
  wrap(<EarlyLeaveInbox />);
  expect(await screen.findByText('3:30 PM')).toBeTruthy();
  expect(screen.getByText('Waiting for team head')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /approve/i }));
  expect(await screen.findByText('Approving…')).toBeTruthy();
  expect(screen.queryByText('Approved')).toBeNull();
  answer({ request: req({ status: 'approved' }) });
  expect(await screen.findByText('Approved')).toBeTruthy();
  expect(api.decideEarlyLeave).toHaveBeenCalledWith('EL1', 'approved', 2, '');
});

it('a rejection needs a reason, and a refusal is shown', async () => {
  api.earlyLeaveInbox.mockResolvedValue({ items: [req()], nextCursor: null });
  api.decideEarlyLeave.mockRejectedValue(new ApiError(409, 'Already decided', '/x'));
  wrap(<EarlyLeaveInbox />);
  fireEvent.click(await screen.findByRole('button', { name: /reject/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Reject request' }));
  expect(screen.getByRole('alert').textContent).toMatch(/write why/);
  expect(api.decideEarlyLeave).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Reason for rejecting'), { target: { value: 'Stock count' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reject request' }));
  await waitFor(() => expect(api.decideEarlyLeave).toHaveBeenCalledWith('EL1', 'rejected', 2, 'Stock count'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Rejected')).toBeNull();
});

it('one employee: HR cancels an approved one with a reason; read only for someone who left', async () => {
  api.employeeEarlyLeave.mockResolvedValue({ items: [req({ status: 'approved' }), req({ id: 'EL2', status: 'rejected' })], nextCursor: null });
  api.cancelEarlyLeaveAsHr.mockResolvedValue({ request: req({ status: 'cancelled' }) });
  const { unmount } = wrap(<EmployeeEarlyLeave employeeId="E1" />);
  const cancel = await screen.findAllByRole('button', { name: /cancel leave early/i });
  expect(cancel).toHaveLength(1);
  fireEvent.click(cancel[0]);
  fireEvent.change(screen.getByLabelText('Reason for cancelling'), { target: { value: 'By mistake' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
  await waitFor(() => expect(api.cancelEarlyLeaveAsHr).toHaveBeenCalledWith('EL1', 'By mistake'));
  unmount();
  wrap(<EmployeeEarlyLeave employeeId="E1" readOnly />);
  await screen.findAllByText(/3:30 PM/);
  expect(screen.queryByRole('button', { name: /cancel leave early/i })).toBeNull();
});
