/** HR's forms for another person: what the phone stops, what it sends, and the retry rule. */
import {
  adjustProblem, canCancel, daysToHalfDays, faceText, homeBody, homeProblem, homeSavedText, loginChoice, loginLine, phoneName, phonesNow, punchProblem, requestIds, staffLeaveBody, staffLeaveProblem,
} from '../src/staff/forms';
import type { EmployeeDevice, StaffLogin } from '../src/api/types';

const login = (x: Partial<StaffLogin> = {}): StaffLogin => ({ id: 'u1', name: 'Neha', email: 'n@x.test', username: '', role: 'staff', team: 'sales', active: true, linkedTo: null, ...x });
const phone = (x: Partial<EmployeeDevice>): EmployeeDevice => ({ deviceId: 'd', platform: 'android', model: '', active: false, pendingApproval: false, boundAt: '', approvedBy: null, revokedAt: null, ...x });

describe('one id per filled-in form', () => {
  test('a retry of the same form keeps its id; a changed form gets a new one', () => {
    let n = 0;
    const ids = requestIds(() => `id-${(n += 1)}`);
    expect(ids(['2026-12-29', 'in', '10:00'])).toBe('id-1');
    expect(ids(['2026-12-29', 'in', '10:00'])).toBe('id-1');
    expect(ids(['2026-12-29', 'out', '10:00'])).toBe('id-2');
  });
});

describe('a clock-in added by HR', () => {
  const ok = { date: '2026-12-29', time: '10:00', note: 'worked at the site' };
  test('needs a real day that is not in the future, a time and a reason', () => {
    expect(punchProblem(ok, '2026-12-29')).toBe('');
    expect(punchProblem({ ...ok, date: '2026-12-30' }, '2026-12-29')).toMatch(/future/);
    expect(punchProblem({ ...ok, date: '2026-02-30' }, '2026-12-29')).toMatch(/Pick a day/);
    expect(punchProblem({ ...ok, time: '' }, '2026-12-29')).toMatch(/Pick a day/);
    expect(punchProblem({ ...ok, note: ' x ' }, '2026-12-29')).toMatch(/Say why/);
  });
});

describe('leave applied by HR', () => {
  const f = { leaveType: 'cl', from: '2026-12-29', to: '2026-12-29', half: 'first' as const, reason: ' phoned in sick ' };
  test('refuses no type, days the wrong way round and no reason', () => {
    expect(staffLeaveProblem(f)).toBe('');
    expect(staffLeaveProblem({ ...f, leaveType: '' })).toMatch(/leave type/);
    expect(staffLeaveProblem({ ...f, to: '2026-12-28' })).toMatch(/last day/);
    expect(staffLeaveProblem({ ...f, reason: 'x' })).toMatch(/Say why/);
  });
  test('a half day is sent only for one day of a type that allows it', () => {
    expect(staffLeaveBody(f, true)).toEqual({ leaveType: 'cl', from: '2026-12-29', to: '2026-12-29', firstHalfOnly: true, secondHalfOnly: false, reason: 'phoned in sick' });
    expect(staffLeaveBody(f, false)).toMatchObject({ firstHalfOnly: false, secondHalfOnly: false });
    expect(staffLeaveBody({ ...f, to: '2026-12-30', half: 'second' }, true)).toMatchObject({ firstHalfOnly: false, secondHalfOnly: false });
  });
});

describe('balance correction', () => {
  test('whole and half days only, plus or minus', () => {
    expect(daysToHalfDays('4')).toBe(8);
    expect(daysToHalfDays('1.5')).toBe(3);
    expect(daysToHalfDays('-2')).toBe(-4);
    expect(daysToHalfDays('−2')).toBe(-4);
    for (const bad of ['', ' ', '0', '1.2', 'four', '1,5']) expect(daysToHalfDays(bad)).toBeNull();
  });
  test('needs a type, days and a reason', () => {
    expect(adjustProblem({ leaveType: 'cl', days: '1', reason: 'opening balance' })).toBe('');
    expect(adjustProblem({ leaveType: '', days: '1', reason: 'opening balance' })).toMatch(/leave type/);
    expect(adjustProblem({ leaveType: 'cl', days: '0', reason: 'opening balance' })).toMatch(/Enter days/);
    expect(adjustProblem({ leaveType: 'cl', days: '1', reason: '' })).toMatch(/Say why/);
  });
});

describe('home days', () => {
  const f = { from: '2026-12-29', to: '2026-12-30', session: 'first_half' as const, reason: 'Quotations' };
  test('several days are always full days', () => {
    expect(homeProblem(f)).toBe('');
    expect(homeBody(f)).toMatchObject({ kind: 'work_from_home', session: 'full' });
    expect(homeBody({ ...f, to: f.from })).toMatchObject({ session: 'first_half' });
    expect(homeProblem({ ...f, to: '2026-12-01' })).toMatch(/last day/);
  });
  test('says "approved" only when the server did approve it', () => {
    expect(homeSavedText({ status: 'approved' })).toMatch(/can clock in from home/);
    expect(homeSavedText({ status: 'pending_hr' })).toMatch(/must approve/);
  });
  test('only waiting and approved requests can be cancelled', () => {
    expect((['pending_head', 'pending_hr', 'approved', 'rejected', 'cancelled'] as const).map(canCancel)).toEqual([true, true, true, false, false]);
  });
});

describe('login, phones and face', () => {
  test('a login used by someone else, or already linked here, cannot be picked', () => {
    const taken = login({ linkedTo: { id: 'e2', name: 'Ravi', employeeCode: 'AB-2' } });
    expect(loginChoice(taken, { id: 'e1' })).toEqual({ free: false, note: 'Used by Ravi (AB-2)' });
    expect(loginChoice(login(), { id: 'e1', user: 'u1' })).toEqual({ free: false, note: 'Linked here' });
    expect(loginChoice(login(), { id: 'e1' }).free).toBe(true);
    // Picking a manager: having a profile is fine.
    expect(loginChoice(taken, {}, true).free).toBe(true);
  });
  test('a company account shows its username, never a placeholder email', () => {
    expect(loginLine(login({ username: 'neha', email: '' }))).toBe('@neha · GTM');
    expect(loginLine(login({ role: 'admin' }))).toBe('n@x.test · Admin');
  });
  test('only the phone in use and the ones waiting are listed', () => {
    const list = [phone({ deviceId: 'a', active: true }), phone({ deviceId: 'b', pendingApproval: true }), phone({ deviceId: 'c' })];
    expect(phonesNow(list).map((d) => d.deviceId)).toEqual(['a', 'b']);
    expect(phoneName(phone({ platform: 'ios' }))).toBe('iPhone');
  });
  test('face status in plain words; an unknown one is shown as sent', () => {
    expect(faceText({ status: 'reenrol_allowed' })).toMatch(/waiting for the person/);
    expect(faceText({ status: 'new_state' as never })).toBe('new_state');
  });
});
