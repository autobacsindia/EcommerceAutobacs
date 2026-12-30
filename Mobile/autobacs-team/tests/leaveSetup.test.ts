/** Leave set up in the app: the form's limits, the exact requests, and the real screens. */
import { render } from './fixtures/render';
import { createLeaveSetupApi, type LeaveTypeSetup } from '../src/api/leaveSetup';
import { ApiError, type Http } from '../src/api/http';
import { istDate } from '../src/lib/dates';
import { compOffBody, compOffProblem, compOffRunText, grantedText, leaveTypeForm, leaveTypeInput, leaveTypeLine, yearClosedText, yearEndText } from '../src/staff/leaveSetup';
import LeaveTypesScreen from '../app/staff/leave-types';
import YearEndScreen from '../app/staff/year-end';

const mockCaps = { isHr: true, canSeeToday: false, canApprove: {} };
const mockApi: Record<string, jest.Mock> = {};
jest.mock('../src/api', () => ({
  api: { capabilities: async () => mockCaps },
  leaveSetupApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a) }),
  errorMessage: (e: Error) => e.message,
}));

const THIS_YEAR = Number(istDate().slice(0, 4));
const el: LeaveTypeSetup = {
  id: 'el/1', code: 'EL', name: 'Earned leave', paid: true, allowHalfDay: false, minNoticeDays: 7, allowNegative: false, active: true,
  annualQuotaHalfDays: 24, accrual: 'monthly', carryForwardMaxHalfDays: 60, documentAfterDays: 0, sandwich: true, encashable: true, rev: 4,
};
const preview = {
  year: 2025, nextYear: 2026, truncated: false, totals: { employees: 1, carriedHalfDays: 60, lapsedHalfDays: 9, alreadyClosed: 0 },
  rows: [{ employee: 'e1', name: 'Asha', employeeCode: 'AB-1', leaveType: 'el', leaveTypeCode: 'EL', leaveTypeName: 'Earned leave', balanceBefore: 69, carry: 60, lapse: 9 }],
};

beforeEach(() => {
  mockCaps.isHr = true;
  for (const k of Object.keys(mockApi)) delete mockApi[k];
  Object.assign(mockApi, { types: jest.fn(async () => [el]), updateType: jest.fn(async () => el), grant: jest.fn(async () => ({ inserted: 3 })), yearEndPreview: jest.fn(async () => preview), closeYear: jest.fn(async () => ({ year: 2025, carriedHalfDays: 60, lapsedHalfDays: 9, rowsClosed: 1 })) });
});

describe('the leave type form', () => {
  const f = leaveTypeForm(el);
  test('opens with what is on file, in days, and sends half-days', () => {
    expect(f).toMatchObject({ days: '12', carryDays: '30', noticeDays: '7' });
    expect(leaveTypeInput({ ...f, days: '7.5' }, false)).toEqual({ input: {
      name: 'Earned leave', paid: true, accrual: 'monthly', annualQuotaHalfDays: 15, carryForwardMaxHalfDays: 60, minNoticeDays: 7, documentAfterDays: 0,
      allowHalfDay: false, sandwich: true, encashable: true, allowNegative: false,
    } });
  });
  test('the website’s limits', () => {
    const problem = (patch: object, isNew = false) => { const r = leaveTypeInput({ ...f, ...patch }, isNew); return 'problem' in r ? r.problem : ''; };
    for (const days of ['', '-1', '1.3', '366', 'x']) expect(problem({ days })).toMatch(/^Days per year/);
    expect(problem({ carryDays: '366' })).toMatch(/^Carry over/);
    expect(problem({ noticeDays: '91' })).toMatch(/0 to 90/);
    expect(problem({ noticeDays: '1.5' })).toMatch(/whole number/);
    expect(problem({ documentDays: '61' })).toMatch(/0 to 60/);
    expect(problem({ name: ' ' })).toMatch(/name/);
    expect(problem({ code: 'C L' }, true)).toMatch(/^Code/);
    expect(problem({ days: '365', carryDays: '0' })).toBe('');
  });
  test('the code goes only with a new type; comp-off never sends a number of days', () => {
    expect(leaveTypeInput({ ...f, code: 'cl' }, true)).toMatchObject({ input: { code: 'CL' } });
    expect(leaveTypeInput(f, false)).not.toHaveProperty('input.code');
    const comp = leaveTypeInput({ ...f, accrual: 'comp_off', days: 'x' }, false);
    expect(comp).toHaveProperty('input');
    for (const k of ['accrual', 'annualQuotaHalfDays', 'carryForwardMaxHalfDays', 'encashable', 'allowNegative']) expect(comp).not.toHaveProperty(`input.${k}`);
  });
  test('one line per type', () => {
    expect(leaveTypeLine(el)).toBe('12 days a year · A little each month');
    expect(leaveTypeLine({ ...el, annualQuotaHalfDays: 0, allowNegative: true })).toBe('No limit');
    expect(leaveTypeLine({ ...el, annualQuotaHalfDays: 0, accrual: 'comp_off' })).toBe('Earned by working a day off');
  });
});

test('words for what the server did', () => {
  expect(grantedText('2026 yearly leave', 0)).toBe('Nothing new. 2026 yearly leave was already given.');
  expect(grantedText('2026 yearly leave', 1)).toContain('(1 entry)');
  expect(yearEndText(preview)).toBe('1 person: 30 days carried into 2026, 4.5 days lapse.');
  expect(yearEndText({ ...preview, rows: [], totals: { ...preview.totals, alreadyClosed: 2 } })).toBe('Nothing left to close for 2025. 2 balances were already closed and stay as they are.');
  expect(yearClosedText({ year: 2025, carriedHalfDays: 0, lapsedHalfDays: 0, rowsClosed: 0 })).toMatch(/already closed/);
  expect(compOffRunText({ skipped: 'x' })).toMatch(/not switched on/);
  expect(compOffRunText({ granted: 2, reversed: 0, lapsed: 1 })).toBe('Done. 1 day added, 0 days taken back, 0.5 days expired.');
});

test('comp-off by hand: a day, a reason, and minus to take back', () => {
  const f = { workDate: '2026-12-25', add: false, half: true, reason: ' worked ' };
  expect(compOffBody(f)).toEqual({ workDate: '2026-12-25', halfDays: -1, reason: 'worked' });
  expect(compOffBody({ ...f, add: true, half: false }).halfDays).toBe(2);
  expect(compOffProblem({ ...f, workDate: '' })).toMatch(/Pick the day/);
  expect(compOffProblem({ ...f, reason: 'ab' })).toMatch(/why/);
});

test('the routes and bodies', async () => {
  const calls: unknown[] = [];
  const rec = (m: string) => async (path: string, body?: unknown) => { calls.push([`${m} ${path}`, body]); return { items: [], leaveType: el }; };
  const a = createLeaveSetupApi({ get: rec('GET'), post: rec('POST'), patch: rec('PATCH') } as unknown as Http);
  await a.types(); await a.createType({ code: 'X' }); await a.updateType('a/1', 4, { active: false }); await a.addStandard(); await a.grant({ month: '2026-12' });
  await a.yearEndPreview(2025); await a.closeYear(2025); await a.compOff('e/1'); await a.runCompOff();
  await a.changeCompOff('e1', { workDate: '2026-12-25', halfDays: 2, reason: 'why', clientRequestId: 'c-12345678' });
  expect(calls).toEqual([
    ['GET /hr/leave-types', undefined], ['POST /hr/leave-types', { code: 'X' }], ['PATCH /hr/leave-types/a%2F1', { active: false, rev: 4, reason: '' }],
    ['POST /hr/leave-types/seed-defaults', {}], ['POST /hr/leave/grants', { month: '2026-12' }], ['GET /hr/leave/year-end/preview?year=2025', undefined],
    ['POST /hr/leave/year-end', { year: 2025 }], ['GET /hr/employees/e%2F1/comp-off', undefined], ['POST /hr/comp-off/run', {}],
    ['POST /hr/employees/e1/comp-off', { workDate: '2026-12-25', halfDays: 2, reason: 'why', clientRequestId: 'c-12345678' }],
  ]);
});

describe('on the screen', () => {
  test('another login sees neither screen, and nothing is asked of the server', async () => {
    mockCaps.isHr = false;
    for (const S of [LeaveTypesScreen, YearEndScreen]) expect((await render(S)).words()).toContain('For HR only');
    expect(mockApi.types).not.toHaveBeenCalled();
    expect(mockApi.yearEndPreview).not.toHaveBeenCalled();
  });
  test('turning a type off asks first; two fast taps send one request with the version on screen', async () => {
    const s = await render(LeaveTypesScreen);
    await s.press('Turn off');
    expect(mockApi.updateType).not.toHaveBeenCalled();
    await s.press('Yes, turn it off', 2);
    expect(mockApi.updateType.mock.calls).toEqual([['el/1', 4, { active: false }]]);
  });
  test('a refusal is shown in the server’s words and the form stays open', async () => {
    mockApi.updateType.mockRejectedValue(new ApiError('This leave type was changed by someone else. Reload and try again.', 409));
    const s = await render(LeaveTypesScreen);
    await s.press('Edit');
    await s.press('Save changes');
    expect(s.words()).toContain('changed by someone else');
    expect(s.words()).toContain('Edit Earned leave (EL)');
  });
  test('giving out leave: one tap, one request, the server’s count', async () => {
    const s = await render(LeaveTypesScreen);
    await s.press(`Give ${THIS_YEAR} yearly leave`, 2);
    expect(mockApi.grant).toHaveBeenCalledTimes(1);
    expect(s.words()).toContain('(3 entries)');
  });
  test('closing a year: figures first, then a confirm that says there is no undo, then once', async () => {
    const s = await render(YearEndScreen);
    expect(mockApi.yearEndPreview).not.toHaveBeenCalled();
    const year = THIS_YEAR - 1;
    await s.press(`Preview ${year} year-end`);
    expect(s.words()).toContain('Left 34.5 · Carried 30 · Lapses 4.5');
    await s.press(`Close ${year} as shown`);
    expect(s.words()).toContain('There is no undo');
    expect(mockApi.closeYear).not.toHaveBeenCalled();
    await s.press(`Yes, close ${year}`, 2);
    expect(mockApi.closeYear.mock.calls).toEqual([[year]]);
    expect(s.words()).toContain('Done. 2025 is closed');
  });
  test('a year the server refuses to close stays open', async () => {
    mockApi.closeYear.mockRejectedValue(new ApiError('2025 has not ended yet. Year-end can run from 1 January 2026.', 422));
    const s = await render(YearEndScreen);
    const year = THIS_YEAR - 1;
    await s.press(`Preview ${year} year-end`);
    await s.press(`Close ${year} as shown`);
    await s.press(`Yes, close ${year}`);
    expect(s.words()).toContain('has not ended yet');
    expect(s.words()).not.toContain('Done.');
  });
});
