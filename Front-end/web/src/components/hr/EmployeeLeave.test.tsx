/** Employee leave: history, apply for them (one id per entry), cancel with reason, balance correction in half-days. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import EmployeeLeave, { daysToHalfDays } from './EmployeeLeave';
import { wrap } from './testUtils';

const employeeLeave = jest.fn();
const listLeaveTypes = jest.fn();
const applyLeaveFor = jest.fn();
const cancelLeaveAsHr = jest.fn();
const adjustLeaveBalance = jest.fn();
const mockTold = jest.fn();
jest.mock('@/components/ui/ActionMessage', () => ({ ...jest.requireActual('@/components/ui/ActionMessage'), showActionMessage: (m: unknown) => mockTold(m) }));
beforeEach(() => mockTold.mockReset());
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    employeeLeave: (...a: unknown[]) => employeeLeave(...a),
    listLeaveTypes: (...a: unknown[]) => listLeaveTypes(...a),
    applyLeaveFor: (...a: unknown[]) => applyLeaveFor(...a),
    cancelLeaveAsHr: (...a: unknown[]) => cancelLeaveAsHr(...a),
    adjustLeaveBalance: (...a: unknown[]) => adjustLeaveBalance(...a),
  },
}));

const CL = { id: 'T1', code: 'CL', name: 'Casual leave', active: true, allowHalfDay: true };
const OLD = { id: 'T9', code: 'XL', name: 'Old type', active: false, allowHalfDay: true };
const approved = {
  id: 'L1', number: 'LV-0012', employee: 'E1', leaveType: 'T1', leaveTypeName: 'Casual leave', from: '2026-12-10', to: '2026-12-11',
  firstHalfOnly: false, secondHalfOnly: false, halfDays: 4, paid: true, reason: 'Family function', status: 'approved', decisions: [], rev: 1, createdAt: '2026-12-01T00:00:00Z',
};
const cancelled = { ...approved, id: 'L2', number: 'LV-0010', status: 'cancelled', reason: 'Trip' };

beforeEach(() => {
  [employeeLeave, listLeaveTypes, applyLeaveFor, cancelLeaveAsHr, adjustLeaveBalance].forEach((f) => f.mockReset());
  listLeaveTypes.mockResolvedValue({ items: [CL, OLD], nextCursor: null });
});

it('lists leave newest first with status; only live requests can be cancelled', async () => {
  employeeLeave.mockResolvedValue({ items: [approved, cancelled], nextCursor: null });
  wrap(<EmployeeLeave employeeId="E1" />);
  expect(await screen.findByText('Family function')).toBeTruthy();
  expect(screen.getByText('Approved')).toBeTruthy();
  expect(screen.getByText('Cancelled')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^cancel leave/i })).toHaveLength(1);
});

it('read-only for someone who has left', async () => {
  employeeLeave.mockResolvedValue({ items: [approved], nextCursor: null });
  wrap(<EmployeeLeave employeeId="E1" readOnly />);
  expect(await screen.findByText('Family function')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /apply leave for them/i })).toBeNull();
  expect(screen.queryByRole('button', { name: /^cancel leave/i })).toBeNull();
});

it('cancelling needs a reason, then waits for the server', async () => {
  employeeLeave.mockResolvedValueOnce({ items: [approved], nextCursor: null }).mockResolvedValue({ items: [{ ...approved, status: 'cancelled', rev: 2 }], nextCursor: null });
  cancelLeaveAsHr.mockResolvedValue({ request: { ...approved, status: 'cancelled' } });
  wrap(<EmployeeLeave employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /^cancel leave/i }));
  fireEvent.click(screen.getByRole('button', { name: /^cancel leave$/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/say why/i);
  fireEvent.change(screen.getByLabelText(/reason for cancelling/i), { target: { value: 'Came to work' } });
  fireEvent.click(screen.getByRole('button', { name: /^cancel leave$/i }));
  await waitFor(() => expect(cancelLeaveAsHr).toHaveBeenCalledWith('L1', 'Came to work'));
  await waitFor(() => expect(mockTold).toHaveBeenCalledWith({
    id: 'hr-leave:L1', title: 'Leave cancelled for this person',
    detail: 'Casual leave, Thu, 10 Dec – Fri, 11 Dec (2 days). Reason: “Came to work”. The days are back in their balance.',
  }));
  expect(await screen.findByText('Cancelled')).toBeTruthy();
});

it('applies leave for them with active types only; a retry reuses the id', async () => {
  employeeLeave.mockResolvedValue({ items: [], nextCursor: null });
  applyLeaveFor.mockRejectedValueOnce(new ApiError(503, 'down', '/x')).mockResolvedValue({ request: approved, replay: false });
  wrap(<EmployeeLeave employeeId="E1" />);
  const open = await screen.findByRole('button', { name: /apply leave for them/i });
  await waitFor(() => expect(open).toBeEnabled());
  fireEvent.click(open);
  const form = screen.getByRole('form', { name: /apply leave/i });
  expect(within(form).queryByRole('option', { name: 'Old type' })).toBeNull();
  fireEvent.click(within(form).getByRole('button', { name: /send for approval/i }));
  expect(await within(form).findByRole('alert')).toHaveTextContent(/say why/i);
  fireEvent.change(within(form).getByLabelText(/reason/i), { target: { value: 'Phoned in sick' } });
  fireEvent.change(within(form).getByLabelText(/half day/i), { target: { value: 'first' } });
  fireEvent.click(within(form).getByRole('button', { name: /send for approval/i }));
  await waitFor(() => expect(applyLeaveFor).toHaveBeenCalledTimes(1));
  expect(await within(form).findByRole('alert')).toBeTruthy();
  fireEvent.click(within(form).getByRole('button', { name: /send for approval/i }));
  await waitFor(() => expect(applyLeaveFor).toHaveBeenCalledTimes(2));
  const [a, b] = applyLeaveFor.mock.calls.map((c) => c[1]);
  expect(b.clientRequestId).toBe(a.clientRequestId);
  // The refused first try said nothing.
  await waitFor(() => expect(mockTold).toHaveBeenCalledTimes(1));
  expect(a).toMatchObject({ leaveType: 'T1', firstHalfOnly: true, secondHalfOnly: false, reason: 'Phoned in sick' });
  await waitFor(() => expect(screen.queryByRole('form', { name: /apply leave/i })).toBeNull());
});

it('corrects a balance in half-days with a reason', async () => {
  employeeLeave.mockResolvedValue({ items: [], nextCursor: null });
  adjustLeaveBalance.mockResolvedValue({});
  wrap(<EmployeeLeave employeeId="E1" />);
  const open = await screen.findByRole('button', { name: /correct a balance/i });
  await waitFor(() => expect(open).toBeEnabled());
  fireEvent.click(open);
  const form = screen.getByRole('form', { name: /correct a leave balance/i });
  fireEvent.change(within(form).getByLabelText(/days/i), { target: { value: '1.3' } });
  fireEvent.change(within(form).getByLabelText(/why/i), { target: { value: 'Opening balance' } });
  fireEvent.click(within(form).getByRole('button', { name: /save correction/i }));
  expect(await within(form).findByRole('alert')).toHaveTextContent(/enter days/i);
  fireEvent.change(within(form).getByLabelText(/days/i), { target: { value: '-1.5' } });
  fireEvent.click(within(form).getByRole('button', { name: /save correction/i }));
  await waitFor(() => expect(adjustLeaveBalance).toHaveBeenCalledWith('E1', expect.objectContaining({ leaveType: 'T1', deltaHalfDays: -3, reason: 'Opening balance' })));
});

it('converts days to half-days', () => {
  expect(daysToHalfDays('4')).toBe(8);
  expect(daysToHalfDays('-0.5')).toBe(-1);
  expect(daysToHalfDays('0')).toBeNull();
  expect(daysToHalfDays('1.25')).toBeNull();
  expect(daysToHalfDays('')).toBeNull();
  expect(daysToHalfDays('abc')).toBeNull();
});
