/** Alarm reasons: server rows as given, "No answer" exits, day/team filters, states. */
import { fireEvent, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import AttendanceReasons from './AttendanceReasons';
import { wrap } from './testUtils';

const attendanceReasons = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: { attendanceReasons: (...a: unknown[]) => attendanceReasons(...a) },
}));

const row = (x: Record<string, unknown>) => ({
  id: 'R1', clientId: 'c-1', date: '2026-12-01', kind: 'clock_in', choice: 'late', reason: 'Bus broke down',
  eventAt: '2026-12-01T04:45:00.000Z', answeredAt: '2026-12-01T04:46:00.000Z', expectedAt: '2026-12-01T06:00:00.000Z',
  overtimeMinutes: null, headNotified: false, createdAt: '2026-12-01T04:46:00.000Z',
  employee: { id: 'E1', name: 'Test Person', employeeCode: 'EMP-1', team: 'sales' },
  ...x,
});

beforeEach(() => attendanceReasons.mockReset());

it('shows each answer with its extra detail, and unanswered exits', async () => {
  attendanceReasons.mockResolvedValue({
    items: [
      row({}),
      row({ id: 'R2', kind: 'clock_out', choice: 'overtime', overtimeMinutes: 90, expectedAt: null, reason: 'Stock count' }),
      row({ id: 'R3', kind: 'left_area', choice: null, reason: '', answeredAt: null, expectedAt: null, headNotified: true, employee: undefined }),
    ],
    nextCursor: null,
  });
  wrap(<AttendanceReasons />);
  const late = (await screen.findByText('Bus broke down')).closest('tr')!;
  expect(within(late).getByText('Late today')).toBeTruthy();
  expect(within(late).getByText(/Will arrive by 11:30/i)).toBeTruthy();
  const ot = screen.getByText('Stock count').closest('tr')!;
  expect(within(ot).getByText('Staying 1h 30m more')).toBeTruthy();
  const left = screen.getByText('Left the work site').closest('tr')!;
  expect(within(left).getByText('No answer')).toBeTruthy();
  expect(within(left).getByText('Team head told')).toBeTruthy();
  expect(within(left).getByText('Former employee')).toBeTruthy();
});

it('asks for the chosen day and team; never a future day', async () => {
  attendanceReasons.mockResolvedValue({ items: [], nextCursor: null });
  wrap(<AttendanceReasons />);
  expect(await screen.findByText('No alarm answers this day')).toBeTruthy();
  const first = attendanceReasons.mock.calls[0][0];
  expect(first).toMatchObject({ team: undefined, cursor: null });
  expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
  await screen.findAllByText('No alarm answers this day');
  const prev = attendanceReasons.mock.calls.at(-1)[0].date;
  expect(new Date(`${prev}T00:00:00Z`).getTime()).toBe(new Date(`${first.date}T00:00:00Z`).getTime() - 86_400_000);
  fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'sales' } });
  await screen.findAllByText('No alarm answers this day');
  expect(attendanceReasons.mock.calls.at(-1)[0]).toMatchObject({ team: 'sales', date: prev });
});

it('shows the server error', async () => {
  attendanceReasons.mockRejectedValue(new ApiError(404, 'Not found', '/x'));
  wrap(<AttendanceReasons />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});
