/** Employee page: month view, HR adds a punch (one id per entry, reason needed, server answer first), face re-setup. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import { EmployeeAttendance, FacePanel, dayChip, istToIso } from './EmployeeAttendance';
import { wrap } from './testUtils';

const employeeMonth = jest.fn();
const addPunch = jest.fn();
const employeeFace = jest.fn();
const allowFaceReenrol = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: async () => ({
  officeHours: [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }],
}) } }));
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    employeeMonth: (...a: unknown[]) => employeeMonth(...a),
    addPunch: (...a: unknown[]) => addPunch(...a),
    employeeFace: (...a: unknown[]) => employeeFace(...a),
    allowFaceReenrol: (...a: unknown[]) => allowFaceReenrol(...a),
  },
}));

const day = {
  date: '2026-12-01', status: 'present', firstIn: '2026-12-01T04:30:00Z', lastOut: '2026-12-01T12:35:00Z',
  workedMinutes: 485, lateMinutes: 0, isLate: false, autoClosed: false, needsReview: false,
};
const summary = { daysInMonth: 31, presentDays: 1, halfDays: 0, absentDays: 2, leaveDays: 0, lateCount: 0, earlyCount: 0 };

beforeEach(() => { [employeeMonth, addPunch, employeeFace, allowFaceReenrol].forEach((f) => f.mockReset()); });

it('shows the month day by day with the counts', async () => {
  employeeMonth.mockResolvedValue({ month: '2026-12', days: [day], summary });
  wrap(<EmployeeAttendance employeeId="E1" />);
  expect(await screen.findByText('Present')).toBeTruthy();
  expect(screen.getByText(/absent/i, { selector: 'p' })).toBeTruthy();
  expect(employeeMonth).toHaveBeenCalledWith('E1', expect.stringMatching(/^\d{4}-\d{2}$/));
});

it('tells HR to record attendance for a manual-attendance person', async () => {
  employeeMonth.mockResolvedValue({ month: '2026-12', days: [], summary });
  wrap(<EmployeeAttendance employeeId="E1" manual />);
  expect(await screen.findByText(/recorded by HR/i)).toBeTruthy();
});

it('read-only for someone who has left: no Add a punch', async () => {
  employeeMonth.mockResolvedValue({ month: '2026-12', days: [], summary });
  wrap(<EmployeeAttendance employeeId="E1" readOnly />);
  expect(await screen.findByText(/no days recorded/i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /add a punch/i })).toBeNull();
});

it('adding a punch needs a reason, and a retry reuses the same id (one punch)', async () => {
  employeeMonth.mockResolvedValue({ month: '2026-12', days: [], summary });
  addPunch.mockRejectedValueOnce(new ApiError(503, 'down', '/x')).mockResolvedValueOnce({ punch: {}, day: null, replay: false });
  wrap(<EmployeeAttendance employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /add a punch/i }));
  // The time starts at the opening time of the day chosen, until HR changes it.
  fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-31' } });
  await waitFor(() => expect(screen.getByLabelText('Time (India)')).toHaveValue('10:00'));
  fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2027-01-02' } });
  expect(screen.getByLabelText('Time (India)')).toHaveValue('09:00');
  fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-01' } });
  fireEvent.click(screen.getByRole('button', { name: /save punch/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/say why/i);
  expect(addPunch).not.toHaveBeenCalled();

  fireEvent.change(screen.getByPlaceholderText(/reason/i), { target: { value: 'Worked at customer site' } });
  fireEvent.click(screen.getByRole('button', { name: /save punch/i }));
  await waitFor(() => expect(addPunch).toHaveBeenCalledTimes(1));
  expect(await screen.findByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /save punch/i }));
  await waitFor(() => expect(addPunch).toHaveBeenCalledTimes(2));
  const [first, second] = addPunch.mock.calls.map((c) => c[1]);
  expect(second.clientPunchId).toBe(first.clientPunchId);
  expect(first).toMatchObject({ type: 'in', at: '2026-12-01T04:30:00.000Z', note: 'Worked at customer site' });
  expect(first.clientPunchId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  // Saved → the form closes.
  await waitFor(() => expect(screen.queryByRole('button', { name: /save punch/i })).toBeNull());
});

it('converts India time to an instant', () => {
  expect(istToIso('2026-12-01', '10:00')).toBe('2026-12-01T04:30:00.000Z');
});

it('day chip prefers "Needs review"', () => {
  expect(dayChip({ ...day, needsReview: true } as never).label).toBe('Needs review');
  expect(dayChip({ ...day, status: 'weekly_off' } as never).label).toBe('Weekly off');
});

it('face: HR allows a new face set-up after confirming', async () => {
  employeeFace.mockResolvedValue({ face: { status: 'enrolled', enrolledAt: '2026-11-25T00:00:00Z' } });
  allowFaceReenrol.mockResolvedValue({ face: { status: 'reenrol_allowed', enrolledAt: null } });
  wrap(<FacePanel employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /allow face set-up again/i }));
  expect(allowFaceReenrol).not.toHaveBeenCalled();
  employeeFace.mockResolvedValue({ face: { status: 'reenrol_allowed', enrolledAt: null } });
  fireEvent.click(screen.getByRole('button', { name: /yes, allow/i }));
  await waitFor(() => expect(allowFaceReenrol).toHaveBeenCalledWith('E1'));
  expect(await screen.findByText(/allowed to set up again/i)).toBeTruthy();
});

it('face: nothing to reset when not set up', async () => {
  employeeFace.mockResolvedValue({ face: { status: 'none', enrolledAt: null } });
  wrap(<FacePanel employeeId="E1" />);
  expect(await screen.findByText(/not set up yet/i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /allow face/i })).toBeNull();
});
