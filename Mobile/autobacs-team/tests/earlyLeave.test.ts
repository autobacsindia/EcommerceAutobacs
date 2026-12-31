import type { AttendanceDay } from '../src/api';
import { createMockApi } from '../src/api/mock';
import { istTime } from '../src/lib/dates';
import { earlyBy, earlyLeaveNote, earlyTimes, earlyWhen, usedText, validateEarlyLeave } from '../src/lib/earlyLeave';
import { markRows } from '../src/lib/marks';
import { pushTarget } from '../src/push/routes';

const o = { start: '09:00', end: '17:00', maxMinutes: 120, graceMinutes: 10 };
const values = (x: Parameters<typeof earlyTimes>[0], now: string | null) => earlyTimes(x, now).map((t) => t.value);

describe('times offered', () => {
  test('every 15 minutes up to the limit, latest first', () => {
    expect(values(o, null)).toEqual(['16:45', '16:30', '16:15', '16:00', '15:45', '15:30', '15:15', '15:00']);
    expect(earlyTimes(o, null)[5]).toEqual({ value: '15:30', label: '3:30 pm', early: '1 h 30 min' });
  });
  test('today: a time that has passed is not offered; none near closing', () => {
    expect(values(o, '16:00')).toEqual(['16:45', '16:30', '16:15']);
    expect(values(o, '16:50')).toEqual([]);
  });
  test('follows HR limits and the free minutes', () => {
    expect(values({ ...o, maxMinutes: 30 }, null)).toEqual(['16:45', '16:30']);
    expect(values({ ...o, maxMinutes: 60, graceMinutes: 20 }, null)).toEqual(['16:30', '16:15', '16:00']);
  });
  test('a night shift counts from the next morning', () => {
    const night = { ...o, start: '22:00', end: '00:30', maxMinutes: 60 };
    expect(values(night, null)).toEqual(['00:15', '00:00', '23:45', '23:30']);
    expect(values(night, '23:50')).toEqual(['00:15', '00:00']);
    expect(values(night, '00:05')).toEqual(['00:15']);
  });
});

test('the form catches obvious mistakes and sends a trimmed reason', () => {
  const ok = { date: '2027-01-04', leaveAt: '15:30', reason: '  Doctor ' };
  expect(validateEarlyLeave(ok, '2027-01-04')).toEqual({ ok: true, input: { date: '2027-01-04', leaveAt: '15:30', reason: 'Doctor' } });
  expect(validateEarlyLeave({ date: '2027-01-03', leaveAt: null, reason: 'x' }, '2027-01-04')).toMatchObject({
    ok: false, errors: { date: expect.stringMatching(/before you leave/), leaveAt: expect.any(String), reason: expect.any(String) },
  });
});

test('words', () => {
  expect([30, 60, 90, 120].map(earlyBy)).toEqual(['30 min', '1 h', '1 h 30 min', '2 h']);
  expect(earlyWhen({ date: '2027-01-04', leaveAt: '15:30', minutesEarly: 90 }, () => '4 Jan')).toBe('4 Jan, 3:30 pm (1 h 30 min early)');
  expect(usedText({ date: '2027-01-31', used: 1, perMonth: 2 })).toBe('1 of 2 used in January');
  expect(istTime(Date.parse('2027-01-04T10:05:00Z'))).toBe('15:35');
});

test('Today says approved only when it is, and nothing after clock-out', () => {
  const r = { id: 'a', number: 'EL-0001', leaveAt: '15:30', status: 'approved' as const };
  expect(earlyLeaveNote(r, 'in')).toMatchObject({ title: 'You can leave at 3:30 pm today', tone: 'ok' });
  expect(earlyLeaveNote({ ...r, status: 'pending_head' }, 'in')).toMatchObject({ tone: 'warn', text: expect.stringMatching(/Not approved yet/) });
  expect(earlyLeaveNote(r, 'out')).toBeNull();
  expect(earlyLeaveNote(null, 'in')).toBeNull();
});

test('an approved early day shows no mark', () => {
  const day = { date: '2027-01-04', isEarly: true, earlyMinutes: 90, earlyMark: false, earlyAllowed: true, isLate: false, lateMinutes: 0 } as AttendanceDay;
  expect(markRows([day])).toEqual([{ date: '2027-01-04', late: 0, early: 90, marks: 0, allowed: true }]);
});

test('a tap on the answer opens that request', () => {
  const id = 'a'.repeat(24);
  expect(pushTarget({ path: '/leave', openPath: `/request/early_leave/${id}` })).toBe(`/request/early_leave/${id}`);
  expect(pushTarget({ path: '/leave', openPath: '/request/early_leave/../x' })).toBe('/leave');
});

test('demo: ask, see it waiting, cancel; the same form twice is one request', async () => {
  const api = createMockApi();
  const input = { clientRequestId: 'client-0001', date: '2027-01-04', leaveAt: '15:30', reason: 'Bank' };
  const { request } = await api.applyEarlyLeave(input);
  expect((await api.applyEarlyLeave(input)).replay).toBe(true);
  expect(request).toMatchObject({ status: 'pending_head', minutesEarly: 90 });
  expect(await api.earlyLeaveOptions('2027-01-04')).toMatchObject({ ok: false, request: { id: request.id } });
  await api.cancelEarlyLeave(request.id);
  expect(await api.earlyLeaveOptions('2027-01-04')).toMatchObject({ ok: true, used: 0 });
});
