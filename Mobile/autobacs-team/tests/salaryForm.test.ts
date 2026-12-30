/** A new salary: what is sent, and the real screen pressed. */
import { createElement } from 'react';
import { render } from './fixtures/render';
import { ApiError } from '../src/api/http';
import type { SalaryStructure } from '../src/api/types';
import { istMonth } from '../src/lib/dates';
import { paiseToTyped, rupeesToPaise } from '../src/staff/money';
import { lineCode, newLine, salaryForm, salaryInput } from '../src/staff/salaryForm';
import { SalaryHistory } from '../src/staff/SalaryHistory';

const mockApi = { staffSalary: jest.fn(), addSalary: jest.fn() };
jest.mock('../src/api', () => ({
  api: { staffSalary: (...a: unknown[]) => mockApi.staffSalary(...a) },
  staffAdminApi: { addSalary: (...a: unknown[]) => mockApi.addSalary(...a) },
  errorMessage: (e: Error) => e.message,
}));

const latest: SalaryStructure = {
  id: 's1', effectiveFrom: '2026-04', grossMonthlyPaise: 2000050, pfApplicable: false, esiApplicable: true, punctualityBonusEligible: false, pfCapAtCeiling: false, ptState: 'KL', tdsMonthlyPaise: 50000,
  components: [{ code: 'basic', label: 'Basic', kind: 'earning', monthlyPaise: 2000050, prorate: true }, { code: 'canteen', label: 'Canteen', kind: 'deduction', monthlyPaise: 10000, prorate: false }],
};

test('rupees are exact paise, or refused', () => {
  expect(['15000', '15,000.5', '₹ 0.05', '0'].map(rupeesToPaise)).toEqual([1500000, 1500050, 5, 0]);
  expect(['', '-5', '1.234', '12345678', '1e5', 'x'].map(rupeesToPaise)).toEqual([null, null, null, null, null, null]);
  for (const p of [0, 5, 1500050, 1500000, 999999999]) expect(rupeesToPaise(paiseToTyped(p))).toBe(p);
});

test('a raise carries everything over, also what the form does not show', () => {
  const out = salaryInput({ ...salaryForm(latest), reason: ' Annual raise ' }, latest);
  expect(out).toEqual({ input: {
    effectiveFrom: istMonth(), components: latest.components, pfApplicable: false, esiApplicable: true, punctualityBonusEligible: false, pfCapAtCeiling: false, ptState: 'KL', tdsMonthlyPaise: 50000, reason: 'Annual raise',
  } });
});

test('checks before sending', () => {
  const f = { ...salaryForm(latest), reason: 'Raise' };
  const line = (patch: object) => salaryInput({ ...f, lines: [f.lines[0], { ...newLine(f.lines), ...patch }] }, latest);
  expect(line({ label: '' })).toEqual({ problem: 'Every line needs a name.' });
  expect(line({ label: 'Travel' })).toHaveProperty('problem', expect.stringMatching(/^Travel: enter/));
  expect(line({ label: 'Travel & food', rupees: '500' })).toHaveProperty('input.components.1', { code: 'travel_food', label: 'Travel & food', kind: 'earning', monthlyPaise: 50000, prorate: true });
  expect(line({ label: 'Basic', rupees: '1' })).toHaveProperty('problem', expect.stringMatching(/short code “basic”/));
  expect(line({ label: 'യാത്ര', rupees: '1' })).toHaveProperty('problem', expect.stringMatching(/short code must be/));
  expect(salaryInput({ ...f, tds: '-1' }, latest)).toHaveProperty('problem', expect.stringMatching(/^TDS/));
  expect(salaryInput({ ...f, reason: 'x' }, latest)).toHaveProperty('problem', expect.stringMatching(/^Say why/));
  expect(lineCode({ code: ' HRA ', label: 'x' })).toBe('hra');
});

describe('on the screen', () => {
  beforeEach(() => {
    mockApi.staffSalary.mockReset().mockResolvedValue({ items: [latest], nextCursor: null });
    mockApi.addSalary.mockReset().mockResolvedValue(latest);
  });
  const open = (readOnly = false) => render(() => createElement(SalaryHistory, { id: 'e1', readOnly }));
  const fill = async (s: Awaited<ReturnType<typeof open>>) => {
    await s.press('New salary');
    await s.type(1, '21000');
    await s.type(s.all((n) => n.type === 'TextInput').length - 1, 'Annual raise');
    await s.press('Check and save');
  };

  test('nothing is sent until HR has read it back; two fast taps send once', async () => {
    const s = await open();
    await fill(s);
    expect(mockApi.addSalary).not.toHaveBeenCalled();
    expect(s.words()).toContain('₹21,000');
    expect(s.words()).toContain('cannot be changed or removed');
    await s.press('Yes, save salary', 2);
    expect(mockApi.addSalary).toHaveBeenCalledTimes(1);
    expect(mockApi.addSalary.mock.calls[0]).toEqual(['e1', expect.objectContaining({ components: [{ ...latest.components[0], monthlyPaise: 2100000 }, latest.components[1]] })]);
    expect(s.words()).toContain('Salary saved.');
  });
  test('changing the form after the check closes the question', async () => {
    const s = await open();
    await fill(s);
    await s.type(1, '99000');
    expect(() => s.target('Yes, save salary')).toThrow();
    await s.press('Check and save');
    expect(s.words()).toContain('₹99,000');
  });
  test('refused: the server’s words, and what was typed is still there', async () => {
    mockApi.addSalary.mockRejectedValue(new ApiError('A salary from 2026-12 already exists. Pay history is never edited — add the change from a later month.', 409));
    const s = await open();
    await fill(s);
    await s.press('Yes, save salary');
    expect(s.words()).toContain('Pay history is never edited');
    await s.press('No, go back');
    expect(s.all((n) => n.type === 'TextInput').map((n) => n.props.value)).toContain('21000');
  });
  test('someone who has left: to read only', async () => {
    const s = await open(true);
    expect(s.words()).toContain('₹20,000.50');
    expect(s.words()).not.toContain('New salary');
  });
});
