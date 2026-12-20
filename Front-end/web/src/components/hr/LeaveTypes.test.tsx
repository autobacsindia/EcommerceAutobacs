/** Leave types: empty → seed, create (days → half-days), edit with rev, turn off, server errors, never optimistic. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import LeaveTypes, { daysToHalfDays } from './LeaveTypes';
import { deferred, wrap } from './testUtils';

const listLeaveTypes = jest.fn();
const createLeaveType = jest.fn();
const updateLeaveType = jest.fn();
const seedDefaultLeaveTypes = jest.fn();
const grantLeave = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    listLeaveTypes: (...a: unknown[]) => listLeaveTypes(...a),
    createLeaveType: (...a: unknown[]) => createLeaveType(...a),
    updateLeaveType: (...a: unknown[]) => updateLeaveType(...a),
    seedDefaultLeaveTypes: (...a: unknown[]) => seedDefaultLeaveTypes(...a),
    grantLeave: (...a: unknown[]) => grantLeave(...a),
    yearEndPreview: jest.fn(), closeLeaveYear: jest.fn(),
  },
}));

const casual = {
  id: 'T1', code: 'CL', name: 'Casual leave', paid: true, annualQuotaHalfDays: 16, accrual: 'yearly_upfront', carryForwardMaxHalfDays: 0,
  encashable: false, allowHalfDay: true, minNoticeDays: 1, sandwich: false, documentAfterDays: 0, allowNegative: false, active: true, rev: 3,
};
const page = (items: unknown[]) => ({ items, nextCursor: null });

beforeEach(() => {
  [listLeaveTypes, createLeaveType, updateLeaveType, seedDefaultLeaveTypes, grantLeave].forEach((m) => m.mockReset());
});

describe('daysToHalfDays', () => {
  it('converts days in 0.5 steps and refuses anything else', () => {
    expect(daysToHalfDays('8')).toBe(16);
    expect(daysToHalfDays('7.5')).toBe(15);
    expect(daysToHalfDays('0')).toBe(0);
    expect(daysToHalfDays('7.3')).toBeNull();
    expect(daysToHalfDays('-1')).toBeNull();
    expect(daysToHalfDays('')).toBeNull();
    expect(daysToHalfDays('366')).toBeNull();
  });
});

it('shows the empty state with the standard set, and seeds it on press', async () => {
  listLeaveTypes.mockResolvedValueOnce(page([])).mockResolvedValue(page([casual]));
  const d = deferred<unknown>();
  seedDefaultLeaveTypes.mockReturnValue(d.promise);
  wrap(<LeaveTypes />);
  expect(await screen.findByText(/no leave types set up yet/i)).toBeTruthy();
  for (const name of ['Casual leave', 'Sick leave', 'Earned leave', 'Leave without pay']) expect(screen.getByText(name)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /add standard leave types/i }));
  await waitFor(() => expect(seedDefaultLeaveTypes).toHaveBeenCalledTimes(1));
  // Not optimistic: still the empty state until the server answers.
  expect(screen.getByRole('button', { name: /adding/i })).toBeDisabled();
  d.resolve({ created: [casual], types: [casual] });
  expect(await screen.findByRole('cell', { name: 'Casual leave' })).toBeTruthy();
  expect(screen.getByText('8 days')).toBeTruthy();
});

it('shows a seed failure from the server', async () => {
  listLeaveTypes.mockResolvedValue(page([]));
  seedDefaultLeaveTypes.mockRejectedValue(new ApiError(403, 'Only HR can do this', '/x'));
  wrap(<LeaveTypes />);
  fireEvent.click(await screen.findByRole('button', { name: /add standard leave types/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText(/no leave types set up yet/i)).toBeTruthy();
});

it('creates a type, sending half-days and an upper-case code', async () => {
  listLeaveTypes.mockResolvedValueOnce(page([casual])).mockResolvedValue(page([casual, { ...casual, id: 'T2', code: 'WFH', name: 'Comp off', rev: 0 }]));
  createLeaveType.mockResolvedValue({ leaveType: { ...casual, id: 'T2' } });
  wrap(<LeaveTypes />);
  fireEvent.click(await screen.findByRole('button', { name: /^add leave type$/i }));
  const form = screen.getByRole('form', { name: /add leave type/i });
  fireEvent.change(within(form).getByLabelText(/^code/i), { target: { value: 'wfh' } });
  fireEvent.change(within(form).getByLabelText(/^name/i), { target: { value: 'Comp off' } });
  fireEvent.change(within(form).getByLabelText(/days per year/i), { target: { value: '7.3' } });
  fireEvent.click(within(form).getByRole('button', { name: /^add leave type$/i }));
  expect(await within(form).findByRole('alert')).toHaveTextContent(/steps of 0.5/);
  expect(createLeaveType).not.toHaveBeenCalled();
  fireEvent.change(within(form).getByLabelText(/days per year/i), { target: { value: '4.5' } });
  fireEvent.click(within(form).getByRole('button', { name: /^add leave type$/i }));
  await waitFor(() => expect(createLeaveType).toHaveBeenCalledWith(expect.objectContaining({
    code: 'WFH', name: 'Comp off', annualQuotaHalfDays: 9, paid: true, accrual: 'yearly_upfront',
  })));
  expect(await screen.findByRole('cell', { name: 'Comp off' })).toBeTruthy();
  expect(screen.queryByRole('form', { name: /add leave type/i })).toBeNull();
});

it('shows the server refusal on create (duplicate code) and keeps the form', async () => {
  listLeaveTypes.mockResolvedValue(page([casual]));
  createLeaveType.mockRejectedValue(new ApiError(409, 'A leave type with code CL already exists', '/x'));
  wrap(<LeaveTypes />);
  fireEvent.click(await screen.findByRole('button', { name: /^add leave type$/i }));
  const form = screen.getByRole('form', { name: /add leave type/i });
  fireEvent.change(within(form).getByLabelText(/^code/i), { target: { value: 'CL' } });
  fireEvent.change(within(form).getByLabelText(/^name/i), { target: { value: 'Casual' } });
  fireEvent.click(within(form).getByRole('button', { name: /^add leave type$/i }));
  expect(await within(form).findByRole('alert')).toHaveTextContent(/already exists/);
});

it('edits a type with its rev and without the code', async () => {
  listLeaveTypes.mockResolvedValueOnce(page([casual])).mockResolvedValue(page([{ ...casual, annualQuotaHalfDays: 20, rev: 4 }]));
  updateLeaveType.mockResolvedValue({ leaveType: { ...casual, annualQuotaHalfDays: 20, rev: 4 } });
  wrap(<LeaveTypes />);
  fireEvent.click(await screen.findByRole('button', { name: /edit casual leave/i }));
  const form = screen.getByRole('form', { name: /edit casual leave/i });
  expect(within(form).queryByLabelText(/^code/i)).toBeNull();
  expect(within(form).getByLabelText(/days per year/i)).toHaveValue(8);
  fireEvent.change(within(form).getByLabelText(/days per year/i), { target: { value: '10' } });
  fireEvent.click(within(form).getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(updateLeaveType).toHaveBeenCalledTimes(1));
  const [id, rev, input] = updateLeaveType.mock.calls[0];
  expect(id).toBe('T1');
  expect(rev).toBe(3);
  expect(input).toMatchObject({ annualQuotaHalfDays: 20, name: 'Casual leave' });
  expect(input).not.toHaveProperty('code');
  expect(await screen.findByText('10 days')).toBeTruthy();
});

it('shows a stale-edit conflict from the server', async () => {
  listLeaveTypes.mockResolvedValue(page([casual]));
  updateLeaveType.mockRejectedValue(new ApiError(409, 'This leave type was changed by someone else. Reload and try again.', '/x'));
  wrap(<LeaveTypes />);
  fireEvent.click(await screen.findByRole('button', { name: /edit casual leave/i }));
  fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed by someone else/);
});

it('turns a type off (not delete) and shows Off only after the server confirms', async () => {
  listLeaveTypes.mockResolvedValueOnce(page([casual])).mockResolvedValue(page([{ ...casual, active: false, rev: 4 }]));
  const d = deferred<unknown>();
  updateLeaveType.mockReturnValue(d.promise);
  wrap(<LeaveTypes />);
  fireEvent.click(await screen.findByRole('button', { name: /turn off casual leave/i }));
  await waitFor(() => expect(updateLeaveType).toHaveBeenCalledWith('T1', 3, { active: false }));
  expect(screen.getByText('On')).toBeTruthy();
  d.resolve({ leaveType: { ...casual, active: false, rev: 4 } });
  expect(await screen.findByText('Off')).toBeTruthy();
  expect(screen.getByRole('button', { name: /turn on casual leave/i })).toBeTruthy();
});

it('gives out this year’s leave and says when nothing new was added', async () => {
  listLeaveTypes.mockResolvedValue(page([casual]));
  grantLeave.mockResolvedValueOnce({ year: 2026, types: ['CL'], inserted: 5 }).mockResolvedValueOnce({ year: 2026, types: ['CL'], inserted: 0 });
  wrap(<LeaveTypes />);
  const btn = await screen.findByRole('button', { name: /yearly leave/i });
  fireEvent.click(btn);
  expect(await screen.findByText(/5 entries/)).toBeTruthy();
  expect(grantLeave).toHaveBeenCalledWith({ year: expect.any(Number) });
  fireEvent.click(btn);
  expect(await screen.findByText(/already given/)).toBeTruthy();
});

it('shows a friendly error when the list fails', async () => {
  listLeaveTypes.mockRejectedValue(new ApiError(500, 'x', '/x'));
  wrap(<LeaveTypes />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
});
