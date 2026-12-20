/** Payroll extra lines: exact rupee→paise, draft-only, one id per entry, remove with confirm, server figures only. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import PayrollExtraLines, { rupeesToPaise } from './PayrollExtraLines';
import { wrap } from './testUtils';

const adjustments = jest.fn();
const addAdjustment = jest.fn();
const cancelAdjustment = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    adjustments: (...a: unknown[]) => adjustments(...a),
    addAdjustment: (...a: unknown[]) => addAdjustment(...a),
    cancelAdjustment: (...a: unknown[]) => cancelAdjustment(...a),
  },
}));

const slip = (employee: string, name: string) => ({
  id: `P-${employee}`, month: '2026-11', employee, name, employeeCode: `C-${employee}`, grossPaise: 1, deductionsPaise: 0, netPaise: 1, warnings: [], released: false, payoutRequest: null,
});
const run = (status: 'draft' | 'locked') => ({
  id: 'R1', month: '2026-11', status, rev: 1, employeeCount: 2, totals: { grossPaise: 0, deductionsPaise: 0, netPaise: 0 },
  payslips: [slip('E2', 'Zara'), slip('E1', 'Anu')], skipped: [], blockedCount: 0,
}) as never;
const bonus = { id: 'A1', employee: 'E1', month: '2026-11', kind: 'bonus', amountPaise: 500000, earning: true, reason: 'Diwali', system: false, cancelled: false };

beforeEach(() => { [adjustments, addAdjustment, cancelAdjustment].forEach((f) => f.mockReset()); });

it('turns rupees into exact paise', () => {
  expect(rupeesToPaise('5000')).toBe(500000);
  expect(rupeesToPaise('₹ 2,500.5')).toBe(250050);
  expect(rupeesToPaise('0.07')).toBe(7);
  expect(rupeesToPaise('1.005')).toBeNull();
  expect(rupeesToPaise('0')).toBeNull();
  expect(rupeesToPaise('-50')).toBeNull();
  expect(rupeesToPaise('abc')).toBeNull();
  // 0.1 + 0.2 style float error can't happen: 19.99 is exactly 1999.
  expect(rupeesToPaise('19.99')).toBe(1999);
});

it('lists lines with names from the run', async () => {
  adjustments.mockResolvedValue({ items: [bonus, { ...bonus, id: 'A2', kind: 'advance_recovery', earning: false, cancelled: true, reason: 'Advance' }], nextCursor: null });
  wrap(<PayrollExtraLines month="2026-11" run={run('draft')} />);
  expect(await screen.findByText('Diwali')).toBeTruthy();
  expect(screen.getAllByText('Anu')).toHaveLength(2);
  expect(screen.getByText('Removed')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^remove/i })).toHaveLength(1);
});

it('locked month: no add, no remove', async () => {
  adjustments.mockResolvedValue({ items: [bonus], nextCursor: null });
  wrap(<PayrollExtraLines month="2026-11" run={run('locked')} />);
  expect(await screen.findByText('Diwali')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /add bonus/i })).toBeNull();
  expect(screen.queryByRole('button', { name: /^remove/i })).toBeNull();
  expect(screen.getByText(/locked/i)).toBeTruthy();
});

it('adds a line with exact paise and the same id on retry', async () => {
  adjustments.mockResolvedValueOnce({ items: [], nextCursor: null }).mockResolvedValue({ items: [bonus], nextCursor: null });
  addAdjustment.mockRejectedValueOnce(new ApiError(503, 'down', '/x')).mockResolvedValue({ adjustment: bonus, replay: false });
  wrap(<PayrollExtraLines month="2026-11" run={run('draft')} />);
  fireEvent.click(await screen.findByRole('button', { name: /add bonus/i }));
  const form = screen.getByRole('form', { name: /add an extra line/i });
  // Sorted by name: Anu first.
  expect((within(form).getByLabelText(/employee/i) as HTMLSelectElement).value).toBe('E1');
  fireEvent.change(within(form).getByLabelText(/amount/i), { target: { value: '5,000' } });
  fireEvent.click(within(form).getByRole('button', { name: /add line/i }));
  expect(await within(form).findByRole('alert')).toHaveTextContent(/what this is for/i);
  fireEvent.change(within(form).getByLabelText(/what for/i), { target: { value: 'Diwali' } });
  fireEvent.click(within(form).getByRole('button', { name: /add line/i }));
  await waitFor(() => expect(addAdjustment).toHaveBeenCalledTimes(1));
  expect(await within(form).findByRole('alert')).toBeTruthy();
  fireEvent.click(within(form).getByRole('button', { name: /add line/i }));
  await waitFor(() => expect(addAdjustment).toHaveBeenCalledTimes(2));
  const [a, b] = addAdjustment.mock.calls.map((c) => c[1]);
  expect(a).toMatchObject({ employeeId: 'E1', kind: 'bonus', amountPaise: 500000, reason: 'Diwali' });
  expect(b.clientRequestId).toBe(a.clientRequestId);
  expect(await screen.findByText('Diwali')).toBeTruthy();
});

it('refuses a bad amount without calling the server', async () => {
  adjustments.mockResolvedValue({ items: [], nextCursor: null });
  wrap(<PayrollExtraLines month="2026-11" run={run('draft')} />);
  fireEvent.click(await screen.findByRole('button', { name: /add bonus/i }));
  fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '12.345' } });
  fireEvent.change(screen.getByLabelText(/what for/i), { target: { value: 'Diwali' } });
  fireEvent.click(screen.getByRole('button', { name: /add line/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/amount in rupees/i);
  expect(addAdjustment).not.toHaveBeenCalled();
});

it('removes a line only after a confirm', async () => {
  adjustments.mockResolvedValueOnce({ items: [bonus], nextCursor: null }).mockResolvedValue({ items: [{ ...bonus, cancelled: true }], nextCursor: null });
  cancelAdjustment.mockResolvedValue({ adjustment: { ...bonus, cancelled: true } });
  wrap(<PayrollExtraLines month="2026-11" run={run('draft')} />);
  fireEvent.click(await screen.findByRole('button', { name: /remove bonus for anu/i }));
  expect(cancelAdjustment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /yes, remove/i }));
  await waitFor(() => expect(cancelAdjustment).toHaveBeenCalledWith('A1', expect.any(String)));
  expect(await screen.findByText('Removed')).toBeTruthy();
});
