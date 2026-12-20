/** Comp-off card + balances list: server numbers only, grant with a reason, replay-safe id, errors shown. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import CompOffPanel, { CompOffBalances } from './CompOffPanel';
import { wrap } from './testUtils';

const employeeCompOff = jest.fn();
const adjustCompOff = jest.fn();
const compOffBalances = jest.fn();
const runCompOff = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    employeeCompOff: (...a: unknown[]) => employeeCompOff(...a),
    adjustCompOff: (...a: unknown[]) => adjustCompOff(...a),
    compOffBalances: (...a: unknown[]) => compOffBalances(...a),
    runCompOff: (...a: unknown[]) => runCompOff(...a),
  },
}));

const summary = (over: Record<string, unknown> = {}) => ({
  enabled: true, leaveType: { id: 'T', code: 'COMP', name: 'Comp-off' }, expiryDays: 60, balance: 2, pending: 0, available: 2,
  credits: [{ workDate: '2026-12-13', expiresOn: '2027-02-11', earned: 2, used: 0, lapsed: 0, left: 2, expired: false }],
  ...over,
});

beforeEach(() => { [employeeCompOff, adjustCompOff, compOffBalances, runCompOff].forEach((m) => m.mockReset()); });

it('shows the balance and each worked day with its use-by date', async () => {
  employeeCompOff.mockResolvedValue(summary());
  wrap(<CompOffPanel employeeId="E1" />);
  expect(await screen.findByText(/Worked Sun, 13 Dec/)).toBeTruthy();
  expect(screen.getByText(/use by Thu, 11 Feb/)).toBeTruthy();
  expect(screen.getByText('1 left')).toBeTruthy();
});

it('points to leave types when comp-off is not switched on', async () => {
  employeeCompOff.mockResolvedValue(summary({ enabled: false, credits: [] }));
  wrap(<CompOffPanel employeeId="E1" />);
  expect(await screen.findByText(/not switched on yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /add or take back/i })).toBeNull();
});

it('takes back half a day with a reason and shows the server answer; asks for a reason first', async () => {
  employeeCompOff.mockResolvedValue(summary());
  adjustCompOff.mockResolvedValue({ entry: { id: 'L', workDate: '2026-12-13', deltaHalfDays: -1 }, replay: false, summary: summary({ balance: 1, available: 1 }) });
  wrap(<CompOffPanel employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /add or take back/i }));
  fireEvent.click(screen.getByLabelText('Take back'));
  fireEvent.change(screen.getByLabelText(/Day worked/), { target: { value: '2026-12-13' } });
  fireEvent.click(screen.getByLabelText(/Half day only/));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Say why/);
  expect(adjustCompOff).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Left at noon' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(adjustCompOff).toHaveBeenCalledTimes(1));
  expect(adjustCompOff.mock.calls[0][1]).toMatchObject({ workDate: '2026-12-13', halfDays: -1, reason: 'Left at noon' });
  expect(adjustCompOff.mock.calls[0][1].clientRequestId).toEqual(expect.any(String));
  expect((await screen.findByRole('status')).textContent).toMatch(/Took back 0.5 day/);
});

it('shows the server refusal (e.g. already used)', async () => {
  employeeCompOff.mockResolvedValue(summary());
  adjustCompOff.mockRejectedValue(new ApiError(422, 'Only 0 day of the 2026-12-13 comp-off is unused. Cancel the leave that uses it first.', '/hr/employees/E1/comp-off'));
  wrap(<CompOffPanel employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /add or take back/i }));
  fireEvent.change(screen.getByLabelText(/Day worked/), { target: { value: '2026-12-13' } });
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Wrong day' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toBeTruthy();
});

it('lists everyone\'s balance and runs the check on demand', async () => {
  compOffBalances.mockResolvedValue({ enabled: true, items: [{ employeeId: 'E1', name: 'Alice', employeeCode: 'AB01', team: 'sales', balance: 3 }] });
  runCompOff.mockResolvedValue({ granted: 2, reversed: 0, lapsed: 1 });
  wrap(<CompOffBalances />);
  expect(await screen.findByText('Alice')).toBeTruthy();
  expect(screen.getByText('1.5')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /check attendance now/i }));
  expect((await screen.findByRole('status')).textContent).toMatch(/1 day\(s\) added, 0 taken back, 0.5 expired/);
});
