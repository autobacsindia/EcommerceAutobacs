/** Work from home / on-duty on an employee's page: HR adds home days once, sees both kinds, cancels with a reason. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import EmployeeAway from './EmployeeAway';
import { wrap } from './testUtils';

const employeeAway = jest.fn();
const addAwayFor = jest.fn();
const cancelAwayAsHr = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    employeeAway: (...a: unknown[]) => employeeAway(...a),
    addAwayFor: (...a: unknown[]) => addAwayFor(...a),
    cancelAwayAsHr: (...a: unknown[]) => cancelAwayAsHr(...a),
  },
}));

const home = {
  id: 'W1', kind: 'work_from_home', number: 'WFH-0001', employee: 'E1', from: '2026-12-24', to: '2026-12-24', session: 'full', dayCount: 1,
  place: '', reason: 'Quotation work', status: 'approved', rev: 0, createdAt: '2026-12-23T05:00:00Z',
};
// An older row: no kind at all.
const duty = { ...home, id: 'O1', kind: undefined, number: 'OD-0001', place: 'Kakkanad', reason: 'Fitting', status: 'cancelled' };

beforeEach(() => [employeeAway, addAwayFor, cancelAwayAsHr].forEach((f) => f.mockReset()));

it('shows both kinds, treats a row without a kind as on-duty, and only live ones can be cancelled', async () => {
  employeeAway.mockResolvedValue({ items: [home, duty], nextCursor: null });
  wrap(<EmployeeAway employeeId="E1" />);
  expect(await screen.findByText('Work from home')).toBeTruthy();
  expect(screen.getByText('On-duty')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^cancel /i })).toHaveLength(1);
});

it('adds a home day, keeping one id when the first try fails', async () => {
  employeeAway.mockResolvedValue({ items: [], nextCursor: null });
  addAwayFor.mockRejectedValueOnce(new ApiError(503, 'down', '/hr/employees/E1/on-duty')).mockResolvedValue({ request: home, replay: false });
  wrap(<EmployeeAway employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /add work from home/i }));
  fireEvent.click(screen.getByRole('button', { name: /^add work from home$/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^add work from home$/i }));
  expect(await screen.findByRole('status')).toHaveTextContent(/can clock in from home/i);
  const [[id, a], [, b]] = addAwayFor.mock.calls;
  expect(id).toBe('E1');
  expect(a).toMatchObject({ kind: 'work_from_home', session: 'full' });
  expect(a.clientRequestId).toBe(b.clientRequestId);
});

it('says so when it still needs approval (HR adding their own)', async () => {
  employeeAway.mockResolvedValue({ items: [], nextCursor: null });
  addAwayFor.mockResolvedValue({ request: { ...home, status: 'pending_hr' }, replay: false });
  wrap(<EmployeeAway employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /add work from home/i }));
  fireEvent.click(screen.getByRole('button', { name: /^add work from home$/i }));
  expect(await screen.findByRole('status')).toHaveTextContent(/must approve/i);
});

it('cancelling needs a reason; nothing to add or cancel for someone who left', async () => {
  employeeAway.mockResolvedValue({ items: [home], nextCursor: null });
  cancelAwayAsHr.mockResolvedValue({ request: { ...home, status: 'cancelled' } });
  const { unmount } = wrap(<EmployeeAway employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /^cancel work from home/i }));
  fireEvent.click(screen.getByRole('button', { name: /cancel these days/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/say why/i);
  expect(cancelAwayAsHr).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/reason for cancelling/i), { target: { value: 'Came to office' } });
  fireEvent.click(screen.getByRole('button', { name: /cancel these days/i }));
  await waitFor(() => expect(cancelAwayAsHr).toHaveBeenCalledWith('W1', 'Came to office'));
  unmount();
  wrap(<EmployeeAway employeeId="E1" readOnly />);
  expect(await screen.findByText('Quotation work')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
