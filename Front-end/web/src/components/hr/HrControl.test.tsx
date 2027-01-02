/** Day editor, several people at once, Admin clock-in and alerts, coming back to work. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { DayPunch, Employee } from '@/lib/hr/types';
import DayEditor, { dayChanges } from './DayEditor';
import BulkSetup from './BulkSetup';
import OfficeChoices from './OfficeChoices';
import ExitPanel from './ExitPanel';
import ShiftForm from './ShiftForm';
import EmployeeForm from './EmployeeForm';
import { dayChip } from './EmployeeAttendance';
import { wrap } from './testUtils';

const names = ['employeeDay', 'editDay', 'setupMany', 'listShifts', 'listSites', 'employeeLogin', 'alerts', 'setAlerts', 'updateEmployee', 'employeeExit', 'rejoin', 'createShift', 'updateShift'];
const api: Record<string, jest.Mock> = Object.fromEntries(names.map((k) => [k, jest.fn()]));
jest.mock('@/lib/hr/api', () => ({ hrApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => api[k](...a) }) }));
let user = { _id: 'me', role: 'admin' };
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user }) }));

const punch = (id: string, type: DayPunch['type'], at: string, status = 'accepted'): DayPunch => ({ id, type, at, status, breakKind: null, place: { kind: 'site', name: 'Head office' } });
const inAt = punch('p1', 'in', '2027-01-01T04:10:25.000Z'); // 09:40
const outLate = punch('p2', 'out', '2027-01-01T19:00:00.000Z'); // 00:30 next day
const emp = { id: 'E1', name: 'Asha', user: 'u1', rev: 4, status: 'active', shift: null, workSites: [], clockNeeded: true } as unknown as Employee;

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listShifts.mockResolvedValue({ items: [{ id: 'S1', name: 'Early', start: '07:00', end: '15:00', active: true }], nextCursor: null });
  api.listSites.mockResolvedValue({ items: [], nextCursor: null });
  user = { _id: 'me', role: 'admin' };
});

describe('changing a day', () => {
  it('sends only what changed; a clock-out after midnight keeps its own date', () => {
    const line = (p: DayPunch, time: string, removed?: boolean) => ({ key: p.id, punch: p, type: p.type, time, removed });
    expect(dayChanges('2027-01-01', [line(inAt, '09:40'), line(outLate, '00:30')])).toEqual([]);
    expect(dayChanges('2027-01-01', [line(inAt, '09:00'), line(outLate, '00:15')])).toEqual([
      { id: 'p1', at: '2027-01-01T03:30:00.000Z' }, { id: 'p2', at: '2027-01-01T18:45:00.000Z' },
    ]);
    expect(dayChanges('2027-01-01', [line(inAt, '09:40', true), { key: 'n', type: 'in', time: '09:05' }])).toEqual([
      { id: 'p1', remove: true }, { type: 'in', at: '2027-01-01T03:35:00.000Z' },
    ]);
  });

  it('needs a reason; a retry after a failure uses the same id, so it saves once', async () => {
    api.employeeDay.mockResolvedValue({ date: '2027-01-01', punches: [inAt, punch('p9', 'out', '2027-01-01T12:00:00Z', 'pending_review')] });
    api.editDay.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ day: null, replay: true });
    const onSaved = jest.fn();
    wrap(<DayEditor employeeId="E1" date="2027-01-01" onClose={jest.fn()} onSaved={onSaved} />);
    fireEvent.change(await screen.findByLabelText('Clock in time'), { target: { value: '09:00' } });
    expect(screen.queryByLabelText('Clock out time')).toBeNull();
    expect(screen.getByText(/waiting for a check/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save day' });
    fireEvent.click(save);
    expect(screen.getByRole('alert')).toHaveTextContent('Say why');
    fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'phone was off' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.editDay).toHaveBeenCalledTimes(1));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Save day' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const [first, second] = api.editDay.mock.calls;
    expect(second[2]).toEqual(first[2]);
    expect(first[2]).toMatchObject({ changes: [{ id: 'p1', at: '2027-01-01T03:30:00.000Z' }], reason: 'phone was off' });
    expect(first[2].clientEditId).toMatch(/^[A-Za-z0-9_-]{8,60}$/);
  });
});

it('sets a shift for several people and names who was refused', async () => {
  api.setupMany.mockResolvedValue({ saved: ['E1'], failed: [{ id: 'E2', name: 'Ravi', message: 'This employee has left' }] });
  const onDone = jest.fn();
  wrap(<BulkSetup ids={['E1', 'E2']} onDone={onDone} onCancel={jest.fn()} />);
  await screen.findByRole('option', { name: /Early/ });
  fireEvent.change(screen.getByLabelText('Shift'), { target: { value: 'S1' } });
  fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2027-02-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save for 2' }));
  await waitFor(() => expect(api.setupMany).toHaveBeenCalledWith(['E1', 'E2'], { shift: 'S1', shiftFrom: '2027-02-01' }, ''));
  expect(await screen.findByText(/Ravi: This employee has left/)).toBeInTheDocument();
  expect(onDone).toHaveBeenCalledWith(['E2']); // only the refused stay ticked
});

describe('clock-in and alerts for the office', () => {
  const alerts = { clock: false, team: false, tasks: true, news: true };
  it('an Admin excuses an Admin and sets their alerts', async () => {
    api.employeeLogin.mockResolvedValue({ login: { id: 'u1', role: 'admin', team: '', active: true } });
    api.alerts.mockResolvedValue({ alerts });
    api.updateEmployee.mockResolvedValue({ employee: { ...emp, clockNeeded: false } });
    api.setAlerts.mockResolvedValue({ alerts: { ...alerts, team: true } });
    wrap(<OfficeChoices employee={emp} />);
    fireEvent.click(await screen.findByLabelText('Has to clock in'));
    await waitFor(() => expect(api.updateEmployee).toHaveBeenCalledWith('E1', 4, { clockNeeded: false }));
    fireEvent.click(await screen.findByLabelText('Staff who did not answer an alarm'));
    await waitFor(() => expect(api.setAlerts).toHaveBeenCalledWith('E1', { team: true }));
    await waitFor(() => expect(screen.getByLabelText('Staff who did not answer an alarm')).toBeChecked());
  });

  it('is not there for other staff', async () => {
    api.employeeLogin.mockResolvedValue({ login: { id: 'u1', role: 'staff', team: 'operations', active: true } });
    wrap(<OfficeChoices employee={emp} />);
    await waitFor(() => expect(api.employeeLogin).toHaveBeenCalled());
    expect(screen.queryByText('Clock-in and alerts')).toBeNull();
    expect(api.alerts).not.toHaveBeenCalled();
  });

  it('HR sees an Admin’s setting but cannot change it, nor their alerts', async () => {
    user = { _id: 'hr', role: 'staff' };
    api.employeeLogin.mockResolvedValue({ login: { id: 'u1', role: 'admin', team: '', active: true } });
    wrap(<OfficeChoices employee={emp} />);
    expect(await screen.findByLabelText('Has to clock in')).toBeDisabled();
    expect(api.alerts).not.toHaveBeenCalled();
  });
});

it('someone who left comes back to the same record', async () => {
  api.employeeExit.mockResolvedValue({ exit: null });
  api.rejoin.mockResolvedValue({ employee: emp });
  wrap(<ExitPanel employee={{ ...emp, status: 'exited', exitDate: '2026-12-10' }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'They came back to work' }));
  const form = screen.getByRole('form', { name: 'Came back to work' });
  fireEvent.change(within(form).getByLabelText('First day back'), { target: { value: '2027-01-04' } });
  expect(within(form).getByRole('button', { name: 'Open the record again' })).toBeDisabled();
  fireEvent.change(within(form).getByLabelText('Why'), { target: { value: 'joined again' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Open the record again' }));
  await waitFor(() => expect(api.rejoin).toHaveBeenCalledWith('E1', '2027-01-04', 'joined again'));
});

it('adds a shift', async () => {
  api.createShift.mockResolvedValue({});
  const onClose = jest.fn();
  wrap(<ShiftForm onClose={onClose} />);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Early ' } });
  fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '07:00' } });
  fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '15:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save shift' }));
  await waitFor(() => expect(api.createShift).toHaveBeenCalledWith({ name: 'Early', start: '07:00', end: '15:00', weeklyOff: [0] }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('a changed shift can start on a chosen day; the field is not there otherwise', async () => {
  const onSubmit = jest.fn().mockResolvedValue({});
  wrap(<EmployeeForm employee={{ ...emp, bank: {}, emergencyContact: {}, onboarding: [] } as unknown as Employee} submitLabel="Save changes" onSubmit={onSubmit} />);
  await screen.findByRole('option', { name: /Early/ });
  expect(screen.queryByLabelText(/First day on this shift/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Shift'), { target: { value: 'S1' } });
  fireEvent.change(screen.getByLabelText(/First day on this shift/), { target: { value: '2027-02-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ shift: 'S1', shiftFrom: '2027-02-01' }));
});

it('an excused day is not called a clock-in', () => {
  const d = { date: '2027-01-02', status: 'present', firstIn: null, lastOut: null, workedMinutes: 0, lateMinutes: 0, isLate: false, autoClosed: false, needsReview: false } as const;
  expect(dayChip({ ...d, noClock: true }).label).toBe('Counted as present');
  expect(dayChip(d).label).toBe('Present');
});
