/** Payroll in the app: what each role sees, what is sent, and that nothing is sent twice or without asking. */
import { render } from './fixtures/render';
import { createPayrollApi, type ExtraLine, type PayrollRun } from '../src/api/payroll';
import { ApiError, type Http } from '../src/api/http';
import { formatMonth, istMonth, shiftMonth } from '../src/lib/dates';
import { extraInput, lineGroups, warningText } from '../src/staff/payroll';
import PayrollScreen from '../app/staff/payroll';

const mockCaps = { isHr: true, isAdmin: false, canSeeToday: false, canApprove: {} };
const mockApi: Record<string, jest.Mock> = {};
jest.mock('../src/api', () => ({
  api: { capabilities: async () => mockCaps },
  payrollApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a) }),
  errorMessage: (e: Error) => e.message,
}));

const month = shiftMonth(istMonth(), -1);
const name = formatMonth(month);
const run = (patch: Partial<PayrollRun> = {}): PayrollRun => ({
  // Totals that do NOT match the rows: the screen must show the server's, never its own sum.
  id: 'r1', month, status: 'draft', rev: 3, employeeCount: 1, totals: { grossPaise: 7700000, deductionsPaise: 70000, netPaise: 7630000 }, blockedCount: 0,
  skipped: [{ employee: 'e3', name: 'Meera Sample', reason: 'No salary set for this month' }], fingerprint: 'abc', payoutsCount: 0,
  payslips: [{ id: 'p1', number: 'PS-1', month, kind: 'monthly', employee: 'e1', name: 'Arjun Demo', employeeCode: 'AB-0010', grossPaise: 3200000, deductionsPaise: 50000, netPaise: 3150000, released: false, warnings: ['attendance_needs_review'] }],
  ...patch,
});
const line: ExtraLine = { id: 'a/1', employee: 'e1', kind: 'bonus', amountPaise: 500000, earning: true, reason: 'Festival', system: false, cancelled: false };
const has = (s: Awaited<ReturnType<typeof render>>, label: string) => { try { s.target(label); return true; } catch { return false; } };

beforeEach(() => {
  Object.assign(mockCaps, { isHr: true, isAdmin: false });
  for (const k of Object.keys(mockApi)) delete mockApi[k];
  mockApi.run = jest.fn(async () => run());
  mockApi.extraLines = jest.fn(async () => [line]);
  mockApi.payslip = jest.fn(async () => ({ number: 'PS-1', netPaise: 3150000, lines: [{ code: 'm', label: 'Marks', kind: 'deduction', amountPaise: 50000, calc: '4 marks → ½ day LOP' }] }));
  for (const k of ['prepare', 'recompute', 'lock', 'unlock', 'approve', 'reopen']) mockApi[k] = jest.fn(async () => run({ rev: 4 }));
  mockApi.raisePayments = jest.fn(async () => undefined);
  mockApi.addExtraLine = jest.fn(async () => line);
  mockApi.removeExtraLine = jest.fn(async () => ({ ...line, cancelled: true }));
});

test('the routes, each step with the version on screen', async () => {
  const calls: unknown[] = [];
  const rec = (m: string) => async (path: string, body?: unknown) => { calls.push([`${m} ${path}`, body]); return {}; };
  const a = createPayrollApi({ get: rec('GET'), post: rec('POST') } as unknown as Http);
  const input = { employeeId: 'e1', kind: 'bonus' as const, amountPaise: 1, reason: 'x', clientRequestId: 'c' };
  await a.run('2026-11'); await a.payslip('e/1', 'p/1'); await a.prepare('2026-11'); await a.recompute('2026-11', 1); await a.lock('2026-11', 2); await a.unlock('2026-11', 3, 'why');
  await a.approve('2026-11', 4, 'fp'); await a.reopen('2026-11', 5, 'why'); await a.raisePayments('2026-11'); await a.extraLines('2026-11'); await a.addExtraLine('2026-11', input); await a.removeExtraLine('a/1');
  const at = '/hr/payroll/2026-11';
  expect(calls).toEqual([
    [`GET ${at}`, undefined], ['GET /hr/employees/e%2F1/payslips/p%2F1', undefined], [`POST ${at}/prepare`, {}], [`POST ${at}/recompute`, { rev: 1 }], [`POST ${at}/lock`, { rev: 2 }], [`POST ${at}/unlock`, { rev: 3, reason: 'why' }],
    [`POST ${at}/approve`, { rev: 4, fingerprint: 'fp' }], [`POST ${at}/reopen`, { rev: 5, reason: 'why' }], [`POST ${at}/payouts`, {}], [`GET ${at}/adjustments`, undefined], [`POST ${at}/adjustments`, input], ['POST /hr/adjustments/a%2F1/cancel', { reason: 'Removed in the RV Team app' }],
  ]);
});
test('only “no payroll yet” is an empty month; any other fault is shown', async () => {
  const failing = (err: Error) => createPayrollApi({ get: async () => { throw err; }, post: jest.fn() } as unknown as Http).run('2026-11');
  await expect(failing(new ApiError('No payroll for this month yet.', 404))).resolves.toBeNull();
  await expect(failing(new ApiError('Not found', 404))).rejects.toThrow('Not found');
  await expect(failing(new ApiError('No internet', 0))).rejects.toThrow();
});
test('an extra line: checks and exact paise', () => {
  const f = { employeeId: 'e1', kind: 'bonus' as const, amount: '2,500.50', reason: ' Diwali ' };
  expect(extraInput(f)).toEqual({ input: { employeeId: 'e1', kind: 'bonus', amountPaise: 250050, reason: 'Diwali' } });
  for (const bad of [{ employeeId: '' }, { amount: '0' }, { amount: '-5' }, { amount: '1.234' }, { reason: 'x' }]) expect(extraInput({ ...f, ...bad })).toHaveProperty('problem');
  expect(warningText('something_new')).toBe('something new');
  expect(lineGroups([{ code: 'a', label: 'PF', kind: 'employer', amountPaise: 1, calc: '' }]).map((g) => g.title)).toEqual(['Paid by the company (not in take-home)']);
});

describe('on the screen', () => {
  test('another login sees none of it, and nothing is asked of the server', async () => {
    mockCaps.isHr = false;
    expect((await render(PayrollScreen)).words()).toContain('For HR only');
    expect(mockApi.run).not.toHaveBeenCalled();
  });
  test('shows the server’s totals, who is left out and the server’s working', async () => {
    const s = await render(PayrollScreen);
    for (const words of ['₹76,300', '₹77,000', '₹31,500', 'Meera Sample: No salary set for this month', 'Some days still need HR’s look']) expect(s.words()).toContain(words);
    await s.press('Explain');
    expect(s.words()).toContain('4 marks → ½ day LOP');
  });
  test('prepare: only for a finished month, once', async () => {
    mockApi.run.mockResolvedValue(null);
    const s = await render(PayrollScreen);
    await s.press(`Prepare ${name}`, 2);
    expect(mockApi.prepare.mock.calls).toEqual([[month]]);
    mockApi.run.mockResolvedValue(null);
    const now = await render(PayrollScreen);
    await now.press('Next month');
    expect(has(now, `Prepare ${formatMonth(istMonth())}`)).toBe(false);
  });
  test('lock asks first, sends once with the version shown', async () => {
    const s = await render(PayrollScreen);
    await s.press(`Check and lock ${name}`);
    expect(mockApi.lock).not.toHaveBeenCalled();
    expect(s.words()).toContain('1 left out of this month');
    expect(s.words()).toContain('until admin approves');
    await s.press('Yes, lock it', 2);
    expect(mockApi.lock.mock.calls).toEqual([[month, 3]]);
  });
  test('refused: the server’s words stay, the new month is read, and the old question is gone', async () => {
    mockApi.lock.mockRejectedValue(new ApiError('Someone changed this payroll since you opened it. Reload and try again.', 409));
    const s = await render(PayrollScreen);
    await s.press(`Check and lock ${name}`);
    mockApi.run.mockResolvedValue(run({ rev: 9, totals: { grossPaise: 1, deductionsPaise: 0, netPaise: 990000 } }));
    await s.press('Yes, lock it');
    expect(s.words()).toContain('Someone changed this payroll');
    expect(s.words()).toContain('₹9,900');
    expect(has(s, 'Yes, lock it')).toBe(false);
  });
  test('a blocked month cannot be locked', async () => {
    mockApi.run.mockResolvedValue(run({ blockedCount: 1 }));
    const s = await render(PayrollScreen);
    expect(has(s, `Check and lock ${name}`)).toBe(false);
    expect(s.words()).toContain('cannot be locked until then');
  });
  test('HR never gets approve, re-open or payments; HR can unlock with a reason', async () => {
    mockApi.run.mockResolvedValue(run({ status: 'locked' }));
    const s = await render(PayrollScreen);
    expect(has(s, 'Approve')).toBe(false);
    await s.press('Unlock');
    await s.press('Unlock');
    expect(mockApi.unlock).not.toHaveBeenCalled();
    await s.type(0, 'Wrong bonus');
    await s.press('Unlock', 2);
    expect(mockApi.unlock.mock.calls).toEqual([[month, 3, 'Wrong bonus']]);
    mockApi.run.mockResolvedValue(run({ status: 'approved' }));
    const approved = await render(PayrollScreen);
    expect(approved.words()).toContain('0 of 1 salary payments raised');
    for (const label of ['Raise the missing payments', 'Re-open', 'Add bonus or deduction', 'Remove line']) expect(has(approved, label)).toBe(false);
  });
  test('admin approves what was on screen, once', async () => {
    mockCaps.isAdmin = true;
    mockApi.run.mockResolvedValue(run({ status: 'locked' }));
    const s = await render(PayrollScreen);
    await s.press('Approve');
    expect(s.words()).toContain('cannot be undone');
    await s.press('Yes, approve', 2);
    expect(mockApi.approve.mock.calls).toEqual([[month, 3, 'abc']]);
  });
  test('an extra line is removed only after a yes, once', async () => {
    const s = await render(PayrollScreen);
    await s.press('Remove line');
    expect(mockApi.removeExtraLine).not.toHaveBeenCalled();
    await s.press('Yes, remove', 2);
    expect(mockApi.removeExtraLine.mock.calls).toEqual([['a/1']]);
    expect(s.words()).toContain('Press “Recalculate”');
  });
  test('an extra line sent again after a lost answer is the same line', async () => {
    mockApi.addExtraLine.mockRejectedValue(new ApiError('The server took too long to answer. Please try again.', 0, 'TIMEOUT'));
    const s = await render(PayrollScreen);
    await s.press('Add bonus or deduction');
    await s.press('Add line');
    expect(s.words()).toContain('Pick the employee.');
    await s.press('Employee: Choose. Tap to change');
    await s.press('Arjun Demo (AB-0010)');
    await s.type(0, '5000');
    await s.type(1, 'Diwali');
    await s.press('Add line', 2);
    await s.press('Add line');
    const ids = mockApi.addExtraLine.mock.calls.map(([, i]) => i.clientRequestId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    await s.type(0, '6000');
    await s.press('Add line');
    expect(mockApi.addExtraLine.mock.calls[2][1]).toMatchObject({ amountPaise: 600000 });
    expect(mockApi.addExtraLine.mock.calls[2][1].clientRequestId).not.toBe(ids[0]);
  });
});
