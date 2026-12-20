/** Attendance fixes: both queues, never optimistic, rev sent, reject needs a reason, conflicts re-read, photo. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import AttendanceFixes, { holdReasonText } from './AttendanceFixes';
import { deferred, wrap } from './testUtils';

const pendingFixes = jest.fn();
const decideFix = jest.fn();
const heldPunches = jest.fn();
const heldPunchPhoto = jest.fn();
const decideHeldPunch = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  hrApi: {
    pendingFixes: (...a: unknown[]) => pendingFixes(...a),
    decideFix: (...a: unknown[]) => decideFix(...a),
    heldPunches: (...a: unknown[]) => heldPunches(...a),
    heldPunchPhoto: (...a: unknown[]) => heldPunchPhoto(...a),
    decideHeldPunch: (...a: unknown[]) => decideHeldPunch(...a),
  },
}));

const fix = {
  id: 'C1', employee: 'E1', employeeName: 'Ravi Kumar', employeeCode: 'EMP-0007', employeeTeam: 'sales',
  date: '2026-12-16', punchType: 'out', at: '2026-12-16T12:30:00Z', reason: 'Phone battery died', status: 'pending', rev: 2, createdAt: '2026-12-17T04:00:00Z',
};
const held = {
  id: 'P1', employee: 'E2', employeeName: 'Anu', employeeCode: 'EMP-0009', employeeTeam: 'operations', type: 'in',
  at: '2026-12-18T04:31:00Z', receivedAt: '2026-12-18T04:31:00Z', date: '2026-12-18', offline: false,
  geo: { verdict: 'inside', distanceM: 20, accuracyM: 10 }, face: { verdict: 'mismatch', score: 0.3, livenessPassed: true }, reasons: ['face'],
};
const empty = { items: [], nextCursor: null };

beforeEach(() => { [pendingFixes, decideFix, heldPunches, heldPunchPhoto, decideHeldPunch].forEach((f) => f.mockReset()); });

it('shows both empty states', async () => {
  pendingFixes.mockResolvedValue(empty);
  heldPunches.mockResolvedValue(empty);
  wrap(<AttendanceFixes />);
  expect(await screen.findByText(/no fix-a-day requests waiting/i)).toBeTruthy();
  expect(await screen.findByText(/no held clock-ins/i)).toBeTruthy();
});

it('one failing queue does not hide the other', async () => {
  pendingFixes.mockRejectedValue(new ApiError(500, 'x', '/x'));
  heldPunches.mockResolvedValue({ items: [held], nextCursor: null });
  wrap(<AttendanceFixes />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
  expect(await screen.findByText('Anu')).toBeTruthy();
});

it('approves a fix with the rev HR saw; the row stays until the server confirms', async () => {
  pendingFixes.mockResolvedValueOnce({ items: [fix], nextCursor: null }).mockResolvedValue(empty);
  heldPunches.mockResolvedValue(empty);
  const d = deferred<unknown>();
  decideFix.mockReturnValue(d.promise);
  wrap(<AttendanceFixes />);
  expect(await screen.findByText('Ravi Kumar')).toBeTruthy();
  expect(screen.getByText('Phone battery died')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^approve$/i }));
  await waitFor(() => expect(decideFix).toHaveBeenCalledWith('C1', 'approve', 2, undefined));
  expect(screen.getByText('Ravi Kumar')).toBeTruthy();
  expect(screen.getByRole('button', { name: /approving/i })).toBeDisabled();
  d.resolve({ correction: { ...fix, status: 'approved' } });
  expect(await screen.findByText(/no fix-a-day requests waiting/i)).toBeTruthy();
});

it('rejecting a fix needs a reason', async () => {
  pendingFixes.mockResolvedValue({ items: [fix], nextCursor: null });
  heldPunches.mockResolvedValue(empty);
  decideFix.mockReturnValue(new Promise(() => {}));
  wrap(<AttendanceFixes />);
  fireEvent.click(await screen.findByRole('button', { name: /^reject$/i }));
  fireEvent.click(screen.getByRole('button', { name: /reject request/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/say why/i);
  expect(decideFix).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/reason for rejecting/i), { target: { value: 'Was not in office' } });
  fireEvent.click(screen.getByRole('button', { name: /reject request/i }));
  await waitFor(() => expect(decideFix).toHaveBeenCalledWith('C1', 'reject', 2, 'Was not in office'));
});

it('a conflict shows the server message and re-reads the queue', async () => {
  pendingFixes.mockResolvedValue({ items: [fix], nextCursor: null });
  heldPunches.mockResolvedValue(empty);
  decideFix.mockRejectedValue(new ApiError(409, 'This correction was already decided', '/x'));
  wrap(<AttendanceFixes />);
  fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  await waitFor(() => expect(pendingFixes.mock.calls.length).toBeGreaterThan(1));
});

it('accepts a held clock-in and shows the face photo on request', async () => {
  pendingFixes.mockResolvedValue(empty);
  heldPunches.mockResolvedValueOnce({ items: [held], nextCursor: null }).mockResolvedValue(empty);
  heldPunchPhoto.mockResolvedValue({ url: 'https://private.test/p1.jpg' });
  decideHeldPunch.mockResolvedValue({ punch: { ...held } });
  wrap(<AttendanceFixes />);
  expect(await screen.findByText('Face did not match')).toBeTruthy();
  expect(heldPunchPhoto).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /see photo/i }));
  expect(await screen.findByAltText(/photo taken at the face check/i)).toHaveAttribute('src', 'https://private.test/p1.jpg');
  fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
  await waitFor(() => expect(decideHeldPunch).toHaveBeenCalledWith('P1', 'accept', undefined));
  expect(await screen.findByText(/no held clock-ins/i)).toBeTruthy();
});

it('names hold reasons in plain words', () => {
  expect(holdReasonText(['face', 'offline_late'])).toBe('Face did not match · Sent late from offline');
  expect(holdReasonText(['zzz'])).toBe('Needs a look');
  expect(holdReasonText([])).toBe('Needs a look');
});
