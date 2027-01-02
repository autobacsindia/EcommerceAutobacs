/** Leaving card: record a resignation, change the day, staying after all, mark as left — server-confirmed only. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import type { Employee } from '@/lib/hr/types';
import ExitPanel, { istToday, parseAssets } from './ExitPanel';
import { wrap } from './testUtils';

const employeeExit = jest.fn();
const recordExit = jest.fn();
const updateExit = jest.fn();
const withdrawExit = jest.fn();
const completeExit = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    employeeExit: (...a: unknown[]) => employeeExit(...a),
    recordExit: (...a: unknown[]) => recordExit(...a),
    updateExit: (...a: unknown[]) => updateExit(...a),
    withdrawExit: (...a: unknown[]) => withdrawExit(...a),
    completeExit: (...a: unknown[]) => completeExit(...a),
  },
}));

const emp = (over: Partial<Employee> = {}) => ({ id: 'E1', status: 'active', exitDate: null, ...over }) as Employee;
const openExit = (over: Record<string, unknown> = {}) => ({
  id: 'X1', employee: 'E1', type: 'resignation', status: 'accepted', open: true, resignedOn: '2026-11-15',
  noticeDays: 30, lastDay: '2026-12-15', reason: 'Moving city', rev: 3, createdAt: '2026-11-15T05:00:00Z',
  assets: [{ label: 'Laptop', returned: false }, { label: 'ID card', returned: true }], ...over,
});

beforeEach(() => { [employeeExit, recordExit, updateExit, withdrawExit, completeExit].forEach((m) => m.mockReset()); });

it('parses the hand-back list and today in India', () => {
  expect(parseAssets('Laptop, ID card,\n , keys')).toEqual([
    { label: 'Laptop', returned: false }, { label: 'ID card', returned: false }, { label: 'keys', returned: false },
  ]);
  expect(istToday(new Date('2026-12-19T20:00:00Z'))).toBe('2026-12-20');
});

it('records a resignation with no money fields in the request', async () => {
  employeeExit.mockResolvedValue({ exit: null });
  recordExit.mockResolvedValue({ exit: openExit() });
  wrap(<ExitPanel employee={emp()} />);
  fireEvent.click(await screen.findByRole('button', { name: /record a resignation/i }));
  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled(); // no last day yet
  fireEvent.change(screen.getByLabelText(/told us on/i), { target: { value: '2026-11-15' } });
  fireEvent.change(screen.getByLabelText(/last working day/i), { target: { value: '2026-12-15' } });
  fireEvent.change(screen.getByLabelText(/things to hand back/i), { target: { value: 'Laptop, ID card' } });
  fireEvent.click(save);
  await waitFor(() => expect(recordExit).toHaveBeenCalledWith('E1', {
    type: 'resignation', resignedOn: '2026-11-15', lastDay: '2026-12-15', reason: '',
    assets: [{ label: 'Laptop', returned: false }, { label: 'ID card', returned: false }],
  }));
});

it('a last day before the resignation day cannot be saved', async () => {
  employeeExit.mockResolvedValue({ exit: null });
  wrap(<ExitPanel employee={emp()} />);
  fireEvent.click(await screen.findByRole('button', { name: /record a resignation/i }));
  fireEvent.change(screen.getByLabelText(/told us on/i), { target: { value: '2026-11-15' } });
  fireEvent.change(screen.getByLabelText(/last working day/i), { target: { value: '2026-11-01' } });
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

it('shows the notice, ticks a returned item and marks as left after a confirm', async () => {
  employeeExit.mockResolvedValue({ exit: openExit() });
  updateExit.mockResolvedValue({ exit: openExit() });
  completeExit.mockResolvedValue({ exit: openExit({ status: 'settled', open: false }) });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  wrap(<ExitPanel employee={emp({ status: 'notice', exitDate: '2026-12-15' })} />);
  expect(await screen.findByText('On notice')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Laptop'));
  await waitFor(() => expect(updateExit).toHaveBeenCalledWith('X1', 3, {
    assets: [{ label: 'Laptop', returned: true }, { label: 'ID card', returned: true }],
  }));
  fireEvent.click(screen.getByRole('button', { name: /mark as left/i }));
  expect(confirm.mock.calls[0][0]).toMatch(/Not handed back yet: Laptop/);
  await waitFor(() => expect(completeExit).toHaveBeenCalledWith('X1', 3));
  confirm.mockRestore();
});

it('hides "Mark as left" before the last day', async () => {
  employeeExit.mockResolvedValue({ exit: openExit({ lastDay: '2999-01-01' }) });
  wrap(<ExitPanel employee={emp({ status: 'notice' })} />);
  expect(await screen.findByText(/you can mark them as left from/i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /mark as left/i })).toBeNull();
});

it('staying after all needs a reason, and shows a server refusal', async () => {
  employeeExit.mockResolvedValue({ exit: openExit() });
  withdrawExit.mockRejectedValue(new ApiError(409, 'The 2026-12 payroll is locked. Unlock it before changing a last working day in that month.', '/x'));
  wrap(<ExitPanel employee={emp({ status: 'notice' })} />);
  fireEvent.click(await screen.findByRole('button', { name: /they are staying/i }));
  const yes = screen.getByRole('button', { name: /yes, they are staying/i });
  expect(yes).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/why\?/i), { target: { value: 'Got a raise' } });
  fireEvent.click(yes);
  await waitFor(() => expect(withdrawExit).toHaveBeenCalledWith('X1', 3, 'Got a raise'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/payroll is locked/);
  expect(screen.getByText('On notice')).toBeTruthy();
});

it('moves the last day with a reason', async () => {
  employeeExit.mockResolvedValue({ exit: openExit() });
  updateExit.mockResolvedValue({ exit: openExit({ lastDay: '2026-12-31' }) });
  wrap(<ExitPanel employee={emp({ status: 'notice' })} />);
  fireEvent.click(await screen.findByRole('button', { name: /change last day/i }));
  fireEvent.change(screen.getByLabelText(/new last working day/i), { target: { value: '2026-12-31' } });
  fireEvent.change(screen.getByLabelText(/why the change/i), { target: { value: 'Handover' } });
  fireEvent.click(screen.getByRole('button', { name: /save new day/i }));
  await waitFor(() => expect(updateExit).toHaveBeenCalledWith('X1', 3, { lastDay: '2026-12-31', reason: 'Handover' }));
});

it('a person who left is read-only, except for coming back', async () => {
  employeeExit.mockResolvedValue({ exit: openExit({ status: 'settled', open: false }) });
  wrap(<ExitPanel employee={emp({ status: 'exited', exitDate: '2026-12-15' })} />);
  expect(await screen.findByText(/read-only/i)).toBeTruthy();
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['They came back to work']);
});
