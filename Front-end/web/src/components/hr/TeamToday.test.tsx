/** Today at a glance: server counts shown as-is, a group click lists its people, errors are friendly. */
import { fireEvent, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import TeamToday from './TeamToday';
import { wrap } from './testUtils';

const teamToday = jest.fn();
const teamTodayPeople = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    teamToday: (...a: unknown[]) => teamToday(...a),
    teamTodayPeople: (...a: unknown[]) => teamTodayPeople(...a),
  },
}));

const summary = {
  date: '2026-12-01', total: 9, truncated: false,
  counts: { present: 4, late: 1, on_leave: 1, not_in: 2, clocked_out: 1, off: 1 },
};
const person = {
  id: 'E1', name: 'Test Person', employeeCode: 'EMP-0001', team: 'sales', designation: 'Advisor',
  status: 'present', off: null, late: true, lateMinutes: 12, firstIn: '2026-12-01T04:52:00Z', shift: { start: '10:00', end: '19:00' },
};

beforeEach(() => { teamToday.mockReset(); teamTodayPeople.mockReset(); });

it('shows the server counts, not a client tally', async () => {
  teamToday.mockResolvedValue(summary);
  wrap(<TeamToday team="sales" />);
  const notIn = await screen.findByRole('button', { name: /^2\s*not in yet$/i });
  expect(within(notIn).getByText('2')).toBeTruthy();
  expect(teamToday).toHaveBeenCalledWith({ team: 'sales' });
});

it('clicking a group lists its people', async () => {
  teamToday.mockResolvedValue(summary);
  teamTodayPeople.mockResolvedValue({ items: [person], nextCursor: null });
  wrap(<TeamToday />);
  fireEvent.click(await screen.findByRole('button', { name: /^1\s*late$/i }));
  expect(await screen.findByText('Test Person')).toBeTruthy();
  expect(screen.getByText('Late 12m')).toBeTruthy();
  expect(teamTodayPeople).toHaveBeenCalledWith({ group: 'late', team: undefined, cursor: null });
});

it('shows a friendly error', async () => {
  teamToday.mockRejectedValue(new ApiError(500, 'x', '/x'));
  wrap(<TeamToday />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
});
