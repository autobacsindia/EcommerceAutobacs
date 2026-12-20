/** Year-end: preview first (server figures), confirm, idempotent message, server refusal shown. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import YearEndClose from './YearEndClose';
import { wrap } from './testUtils';

const yearEndPreview = jest.fn();
const closeLeaveYear = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    yearEndPreview: (...a: unknown[]) => yearEndPreview(...a),
    closeLeaveYear: (...a: unknown[]) => closeLeaveYear(...a),
  },
}));

const lastYear = Number(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 4)) - 1;
const preview = {
  year: lastYear, nextYear: lastYear + 1, truncated: false,
  rows: [{ employee: 'E1', name: 'Ravi', employeeCode: 'E7', leaveType: 'T1', leaveTypeCode: 'EL', leaveTypeName: 'Earned leave', balanceBefore: 24, carry: 10, lapse: 14, balanceAfter: 0, nextYearIn: 10 }],
  totals: { employees: 1, carriedHalfDays: 10, lapsedHalfDays: 14, alreadyClosed: 0 },
};

beforeEach(() => { yearEndPreview.mockReset(); closeLeaveYear.mockReset(); });

it('does nothing until asked; preview shows each person before anything changes', async () => {
  yearEndPreview.mockResolvedValue(preview);
  wrap(<YearEndClose />);
  expect(yearEndPreview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /preview/i }));
  expect(await screen.findByText('Ravi')).toBeTruthy();
  expect(yearEndPreview).toHaveBeenCalledWith(lastYear);
  const cells = screen.getAllByRole('cell').map((c) => c.textContent);
  expect(cells).toEqual(expect.arrayContaining(['12', '5', '7']));
  expect(closeLeaveYear).not.toHaveBeenCalled();
});

it('closes only after the confirm and reports the server totals', async () => {
  yearEndPreview.mockResolvedValueOnce(preview).mockResolvedValue({ ...preview, rows: [], totals: { employees: 0, carriedHalfDays: 0, lapsedHalfDays: 0, alreadyClosed: 1 } });
  closeLeaveYear.mockResolvedValue({ year: lastYear, carriedHalfDays: 10, lapsedHalfDays: 14, rowsClosed: 1 });
  wrap(<YearEndClose />);
  fireEvent.click(screen.getByRole('button', { name: /preview/i }));
  fireEvent.click(await screen.findByRole('button', { name: /as shown/i }));
  expect(closeLeaveYear).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /yes, close/i }));
  await waitFor(() => expect(closeLeaveYear).toHaveBeenCalledWith(lastYear));
  expect(await screen.findByRole('status')).toHaveTextContent(/5 days carried/i);
  expect(await screen.findByText(/nothing left to close/i)).toBeTruthy();
});

it('says so when the year was already closed', async () => {
  yearEndPreview.mockResolvedValue(preview);
  closeLeaveYear.mockResolvedValue({ year: lastYear, carriedHalfDays: 0, lapsedHalfDays: 0, rowsClosed: 0 });
  wrap(<YearEndClose />);
  fireEvent.click(screen.getByRole('button', { name: /preview/i }));
  fireEvent.click(await screen.findByRole('button', { name: /as shown/i }));
  fireEvent.click(screen.getByRole('button', { name: /yes, close/i }));
  expect(await screen.findByRole('status')).toHaveTextContent(/already closed/i);
});

it('shows the server refusal', async () => {
  yearEndPreview.mockResolvedValue(preview);
  closeLeaveYear.mockRejectedValue(new ApiError(422, 'This year has not ended yet.', '/x'));
  wrap(<YearEndClose />);
  fireEvent.click(screen.getByRole('button', { name: /preview/i }));
  fireEvent.click(await screen.findByRole('button', { name: /as shown/i }));
  fireEvent.click(screen.getByRole('button', { name: /yes, close/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
});
