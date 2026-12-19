/**
 * On-duty decisions in the HR panel: never optimistic, a rejection needs a
 * reason, a conflict leaves the row undecided with the server's words.
 */
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api-types';
import OnDutyInbox from './OnDutyInbox';

const onDutyInbox = jest.fn();
const decideOnDuty = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    onDutyInbox: (...a: unknown[]) => onDutyInbox(...a),
    decideOnDuty: (...a: unknown[]) => decideOnDuty(...a),
  },
}));

const req = (over: Record<string, unknown> = {}) => ({
  id: 'OD1', employee: 'E1', employeeName: 'Field Person', employeeCode: 'EMP-0002', from: '2026-12-04', to: '2026-12-04',
  session: 'full', dayCount: 1, place: 'Customer site, Kakkanad', reason: 'Screen installation', status: 'pending_hr', rev: 2,
  createdAt: '2026-12-03T05:00:00Z', ...over,
});

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  onDutyInbox.mockReset();
  decideOnDuty.mockReset();
});

it('lists the waiting request with place and day count', async () => {
  onDutyInbox.mockResolvedValue({ items: [req()], nextCursor: null });
  wrap(<OnDutyInbox />);
  const row = (await screen.findByText('Field Person')).closest('tr')!;
  expect(within(row).getByText('Customer site, Kakkanad')).toBeTruthy();
  expect(within(row).getByText('1 day')).toBeTruthy();
});

it('approves with the rev it was shown, and says Approved only after the server answers', async () => {
  onDutyInbox.mockResolvedValue({ items: [req()], nextCursor: null });
  decideOnDuty.mockResolvedValue({ request: req({ status: 'approved', rev: 3 }) });
  wrap(<OnDutyInbox />);
  const row = (await screen.findByText('Field Person')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: /approve/i }));
  await waitFor(() => expect(within(row).getByText('Approved')).toBeTruthy());
  expect(decideOnDuty).toHaveBeenCalledWith('OD1', 'approved', 2, '');
});

it('a rejection needs a reason', async () => {
  onDutyInbox.mockResolvedValue({ items: [req({ session: 'first_half', dayCount: 0.5 })], nextCursor: null });
  wrap(<OnDutyInbox />);
  const row = (await screen.findByText('Field Person')).closest('tr')!;
  expect(within(row).getByText('½ day')).toBeTruthy();
  fireEvent.click(within(row).getByRole('button', { name: /reject/i }));
  fireEvent.click(within(row).getByRole('button', { name: /reject on-duty/i }));
  expect(await within(row).findByRole('alert')).toBeTruthy();
  expect(decideOnDuty).not.toHaveBeenCalled();
});

it('a conflict leaves the row undecided and shows why', async () => {
  onDutyInbox.mockResolvedValue({ items: [req()], nextCursor: null });
  decideOnDuty.mockRejectedValue(new ApiError(409, 'These dates overlap approved leave LV-0007. Cancel the leave or reject this on-duty.', '/x'));
  wrap(<OnDutyInbox />);
  const row = (await screen.findByText('Field Person')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: /approve/i }));
  expect(await within(row).findByText(/overlap approved leave/)).toBeTruthy();
  expect(within(row).queryByText('Approved')).toBeNull();
});
