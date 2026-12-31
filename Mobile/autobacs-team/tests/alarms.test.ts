/**
 * Attendance alarms on the phone: when it rings (plan), what an answer must
 * hold (answers), that answers survive no signal and are sent once (outbox),
 * that a ringing alarm opens only its own screen (routes), and when leaving
 * the work site rings (workSite).
 */
jest.mock('expo-location', () => ({
  getLastKnownPositionAsync: jest.fn(async () => null),
  GeofencingEventType: { Enter: 1, Exit: 2 },
}));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('../src/alarms/native', () => ({ ringNow: jest.fn(async () => undefined) }));

import { ApiError } from '../src/api/http';
import type { AlarmAnswer, AlarmAnswerInput, AlarmPlan, AttendanceStatus } from '../src/api/types';
import { buildAnswer, suggestArrival } from '../src/alarms/answers';
import { createOutbox, localAnswers, openLeftArea } from '../src/alarms/outbox';
import { breaksLeft, istAt, ringsFor, ringsToSchedule, signature, withQueuedPunches, MAX_RINGS } from '../src/alarms/plan';
import { exitShouldRing, EXIT_DEBOUNCE_MS, nextContext, watchKey } from '../src/alarms/workSite';
import { alarmShowing, markAlarmShowing } from '../src/alarms/showing';
import { alarmTarget, pushTarget } from '../src/push/routes';
import type { JsonStore } from '../src/punch/queue';

const TUE = '2026-12-01';
const ist = (date: string, hhmm: string) => istAt(date, hhmm);

function plan(x: Partial<AlarmPlan> = {}): AlarmPlan {
  return {
    enabled: { clockIn: true, clockOut: true, leftArea: true, breakOver: true },
    graceMinutes: 10,
    repeatMinutes: 5,
    repeatTimes: 3,
    breaks: { perDay: 2, minutes: 30, used: 0, startedAt: null },
    quietDays: {},
    answers: [],
    ...x,
  };
}

function status(state: AttendanceStatus['today']['state'], p: Partial<AlarmPlan> = {}, x: Partial<AttendanceStatus> = {}): AttendanceStatus {
  return {
    date: TUE,
    face: { status: 'enrolled', consentVersion: 'v', consentCurrent: true, currentConsentVersion: 'v', enrolledAt: null },
    manualAttendance: false,
    anywhereAllowed: false,
    shift: { id: 's', name: 'Day', start: '10:00', end: '18:00', weeklyOff: [0], graceMinutes: 10 },
    sites: [],
    today: { state, allowedTypes: [], punches: [], day: null },
    alarms: plan(p),
    ...x,
  };
}

const answer = (x: Partial<AlarmAnswer>): AlarmAnswer => ({
  id: 'r1', clientId: 'c-00000001', date: TUE, kind: 'clock_in', choice: 'late', reason: 'Bus', eventAt: '', answeredAt: new Date(ist(TUE, '10:12')).toISOString(), expectedAt: null, overtimeMinutes: null, ...x,
});

const today = (rings: ReturnType<typeof ringsFor>) => rings.filter((r) => r.id.includes(TUE));

describe('when the phone rings', () => {
  test('hours that change on a date: each day rings by its own start, even for a phone not opened since', () => {
    // Thursday 31 December, still on 10 to 6. Friday 1 January is a holiday; Saturday opens at 9.
    const s = status('in', { quietDays: { '2027-01-01': 'holiday' }, startByDate: { '2026-12-31': '10:00', '2027-01-01': '09:00', '2027-01-02': '09:00', '2027-01-04': '09:00' } }, { date: '2026-12-31' });
    const rings = ringsFor(s, ist('2026-12-31', '16:00'));
    const first = (day: string) => rings.find((r) => r.id === `alarm-clock_in-${day}-0`);
    expect(first('2027-01-01')).toBeUndefined();
    expect(first('2027-01-02')!.at).toBe(ist('2027-01-02', '09:10'));
    expect(first('2027-01-02')!.body).toContain('9:00 am');
    expect(rings.find((r) => r.kind === 'clock_out')!.at).toBe(ist('2026-12-31', '18:00')); // today is unchanged
  });

  test('clock-in: 10:10, 10:15, 10:20 today, then each working day; never on Sunday', () => {
    const rings = ringsFor(status('none'), ist(TUE, '08:00'));
    const t = today(rings).filter((r) => r.kind === 'clock_in');
    expect(t.map((r) => r.at)).toEqual([ist(TUE, '10:10'), ist(TUE, '10:15'), ist(TUE, '10:20')]);
    expect(t[0].title).toBe("You haven't clocked in");
    expect(t[1].title).toMatch(/reminder/);
    // 2026-12-06 is a Sunday: no ring that day
    expect(rings.some((r) => r.id.includes('2026-12-06'))).toBe(false);
    expect(rings.some((r) => r.id.includes('2026-12-07'))).toBe(true);
  });
  test('only future rings; clocked in → no clock-in alarm today', () => {
    expect(today(ringsFor(status('none'), ist(TUE, '10:16'))).map((r) => r.at)).toEqual([ist(TUE, '10:20')]);
    expect(today(ringsFor(status('in'), ist(TUE, '08:00'))).some((r) => r.kind === 'clock_in')).toBe(false);
  });
  test('quiet days (holiday, leave) and a switched-off alarm ring nothing', () => {
    expect(today(ringsFor(status('none', { quietDays: { [TUE]: 'holiday' } }), ist(TUE, '08:00')))).toEqual([]);
    expect(ringsFor(status('none', { enabled: { clockIn: false, clockOut: true, leftArea: true, breakOver: true } }), ist(TUE, '08:00'))).toEqual([]);
    expect(ringsFor(status('none', {}, { manualAttendance: true }), ist(TUE, '08:00'))).toEqual([]);
    expect(ringsFor({ ...status('none'), alarms: undefined }, ist(TUE, '08:00'))).toEqual([]);
  });
  test('"late until 11:30" moves today\'s alarm; "not coming" ends it', () => {
    const late = answer({ expectedAt: new Date(ist(TUE, '11:30')).toISOString() });
    const r = today(ringsFor(status('none', { answers: [late] }), ist(TUE, '10:13')));
    expect(r.map((x) => x.at)).toEqual([ist(TUE, '11:30'), ist(TUE, '11:35'), ist(TUE, '11:40')]);
    expect(r[0].title).toMatch(/11:30 am/);
    const no = answer({ choice: 'not_coming' });
    expect(today(ringsFor(status('none', { answers: [no] }), ist(TUE, '10:13')))).toEqual([]);
  });
  test('an answer saved offline counts at once', () => {
    const local = localAnswers(
      [{ employeeId: 'e', date: TUE, savedAt: new Date(ist(TUE, '10:12')).toISOString(), attempts: 0, input: { clientId: 'c-1234567', kind: 'clock_in', choice: 'late', reason: 'x', expectedAt: new Date(ist(TUE, '12:00')).toISOString() } }],
      'e',
    );
    expect(today(ringsFor(status('none'), ist(TUE, '10:13'), local))[0].at).toBe(ist(TUE, '12:00'));
  });
  test('clock-out at shift end; "still working, 1 h" moves it; "forgot" ends it', () => {
    expect(ringsFor(status('in'), ist(TUE, '17:00')).filter((r) => r.kind === 'clock_out').map((r) => r.at)).toEqual([ist(TUE, '18:00'), ist(TUE, '18:05'), ist(TUE, '18:10')]);
    const ot = answer({ kind: 'clock_out', choice: 'overtime', overtimeMinutes: 60, answeredAt: new Date(ist(TUE, '18:02')).toISOString() });
    const r = ringsFor(status('in', { answers: [ot] }), ist(TUE, '18:03')).filter((x) => x.kind === 'clock_out');
    expect(r[0].at).toBe(ist(TUE, '19:02'));
    expect(r[0].title).toBe('Time to clock out?');
    const forgot = answer({ kind: 'clock_out', choice: 'forgot' });
    expect(ringsFor(status('in', { answers: [forgot] }), ist(TUE, '18:03')).filter((x) => x.kind === 'clock_out')).toEqual([]);
    expect(ringsFor(status('out'), ist(TUE, '17:00')).filter((x) => x.kind === 'clock_out')).toEqual([]);
  });
  test('overnight shift: clock-out alarm is the next morning', () => {
    const s = status('in', {}, { shift: { id: 'n', name: 'Night', start: '22:00', end: '06:00', weeklyOff: [], graceMinutes: 0 } });
    expect(ringsFor(s, ist(TUE, '23:00')).find((r) => r.kind === 'clock_out')?.at).toBe(ist('2026-12-02', '06:00'));
  });
  test('break over: start + 30 min, while on the break only', () => {
    const started = new Date(ist(TUE, '13:00')).toISOString();
    const r = ringsFor(status('break', { breaks: { perDay: 2, minutes: 30, used: 1, startedAt: started } }), ist(TUE, '13:05')).filter((x) => x.kind === 'break_over');
    expect(r.map((x) => x.at)).toEqual([ist(TUE, '13:30'), ist(TUE, '13:35'), ist(TUE, '13:40')]);
    expect(ringsFor(status('in', { breaks: { perDay: 2, minutes: 30, used: 1, startedAt: null } }), ist(TUE, '13:05')).some((x) => x.kind === 'break_over')).toBe(false);
  });
  test('ids are stable (a reschedule replaces, never doubles) and the list is capped', () => {
    const a = ringsFor(status('none'), ist(TUE, '08:00'));
    const b = ringsFor(status('none'), ist(TUE, '08:01'));
    expect(signature(a)).toBe(signature(b));
    expect(new Set(a.map((r) => r.id)).size).toBe(a.length);
    expect(a.length).toBeLessThanOrEqual(MAX_RINGS);
  });
  test('breaks left', () => {
    expect(breaksLeft(plan({ breaks: { perDay: 2, minutes: 30, used: 2, startedAt: null } }))).toEqual({ used: 2, perDay: 2, left: 0 });
    expect(breaksLeft(plan({ breaks: { perDay: 0, minutes: 30, used: 5, startedAt: null } }))).toBeNull();
    expect(breaksLeft(undefined)).toBeNull();
  });
});

describe('a break saved with no connection still rings when it is over', () => {
  const at = (hhmm: string) => new Date(ist(TUE, hhmm)).toISOString();
  test('the server still says "in": the waiting break_start schedules the break-over alarm', () => {
    const s = withQueuedPunches(status('in'), [{ type: 'break_start', at: at('13:00'), state: 'pending' }]);
    expect(s.today.state).toBe('break');
    expect(s.alarms!.breaks.used).toBe(1);
    const br = ringsFor(s, ist(TUE, '13:01')).filter((r) => r.kind === 'break_over');
    expect(br.map((r) => r.at)).toEqual([ist(TUE, '13:30'), ist(TUE, '13:35'), ist(TUE, '13:40')]);
  });
  test('the same alarm ids as once the server has it (no double ring after it is sent)', () => {
    const offline = ringsFor(withQueuedPunches(status('in'), [{ type: 'break_start', at: at('13:00'), state: 'pending' }]), ist(TUE, '13:01'));
    const sent = ringsFor(status('break', { breaks: { perDay: 2, minutes: 30, used: 1, startedAt: at('13:00') } }), ist(TUE, '13:01'));
    expect(signature(offline.filter((r) => r.kind === 'break_over'))).toBe(signature(sent.filter((r) => r.kind === 'break_over')));
  });
  test('a waiting break_end stops it; refused, expired and other days do not count', () => {
    const ended = withQueuedPunches(status('break', { breaks: { perDay: 2, minutes: 30, used: 1, startedAt: at('13:00') } }), [{ type: 'break_end', at: at('13:20'), state: 'pending' }]);
    expect(ended.today.state).toBe('in');
    expect(ringsFor(ended, ist(TUE, '13:21')).some((r) => r.kind === 'break_over')).toBe(false);
    const base = status('in');
    expect(withQueuedPunches(base, [{ type: 'break_start', at: at('13:00'), state: 'refused' }])).toBe(base);
    expect(withQueuedPunches(base, [{ type: 'break_start', at: new Date(ist('2026-11-30', '13:00')).toISOString(), state: 'pending' }])).toBe(base);
  });
});

describe('the answer form', () => {
  const now = ist(TUE, '10:15');
  const base = { clientId: 'c-00000001', kind: 'clock_in' as const, reason: 'Bus broke down' };
  test('needs a choice and a real reason', () => {
    expect(buildAnswer({ ...base, choice: null }, now, TUE)).toEqual({ ok: false, error: 'Pick one answer.' });
    expect(buildAnswer({ ...base, choice: 'overtime' }, now, TUE)).toEqual({ ok: false, error: 'Pick one answer.' });
    expect(buildAnswer({ ...base, choice: 'not_coming', reason: ' x ' }, now, TUE)).toEqual({ ok: false, error: 'Please write the reason.' });
    expect(buildAnswer({ ...base, choice: 'not_coming', reason: '  Fever   today ' }, now, TUE)).toEqual({ ok: true, input: { ...base, choice: 'not_coming', reason: 'Fever today' } });
  });
  test('late: a future arrival time today, within 12 h', () => {
    expect(buildAnswer({ ...base, choice: 'late', arriveAt: '10:00' }, now, TUE)).toMatchObject({ ok: false });
    expect(buildAnswer({ ...base, choice: 'late', arriveAt: '25:00' }, now, TUE)).toMatchObject({ ok: false });
    const ok = buildAnswer({ ...base, choice: 'late', arriveAt: '11:30' }, now, TUE);
    expect(ok).toMatchObject({ ok: true, input: { expectedAt: new Date(ist(TUE, '11:30')).toISOString() } });
  });
  test('still working: needs a length', () => {
    const d = { clientId: 'c-00000001', kind: 'clock_out' as const, reason: 'Delivery', choice: 'overtime' as const };
    expect(buildAnswer(d, now, TUE)).toMatchObject({ ok: false });
    expect(buildAnswer({ ...d, overtimeMinutes: 60 }, now, TUE)).toMatchObject({ ok: true, input: { overtimeMinutes: 60 } });
  });
  test('arrival suggestion: next half hour, at least 30 min ahead', () => {
    expect(suggestArrival(ist(TUE, '10:12'))).toBe('11:00');
    expect(suggestArrival(ist(TUE, '10:00'))).toBe('10:30');
    expect(suggestArrival(ist(TUE, '23:50'))).toBe('23:30');
  });
});

function memStore(): JsonStore & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    read: async <T,>(k: string) => (k in data ? (JSON.parse(JSON.stringify(data[k])) as T) : null),
    write: async (k: string, v: unknown) => {
      data[k] = JSON.parse(JSON.stringify(v));
    },
  };
}

describe('answers waiting to send', () => {
  const input = (x: Partial<AlarmAnswerInput> = {}): AlarmAnswerInput => ({ clientId: 'c-00000001', kind: 'clock_in', choice: 'not_coming', reason: 'Fever', ...x });
  const ok = async (i: AlarmAnswerInput) => ({ reason: answer({ clientId: i.clientId, choice: i.choice }) });

  test('saved first, sent once, then gone', async () => {
    const box = createOutbox(memStore(), () => ist(TUE, '10:20'));
    await box.save('e1', input());
    expect(await box.list()).toHaveLength(1);
    const send = jest.fn(ok);
    expect((await box.flush('e1', send)).sent).toHaveLength(1);
    expect(await box.list()).toEqual([]);
    await box.flush('e1', send);
    expect(send).toHaveBeenCalledTimes(1);
  });
  test('no signal: kept and retried; a refusal is kept with its message, not resent', async () => {
    const box = createOutbox(memStore(), () => ist(TUE, '10:20'));
    await box.save('e1', input());
    await box.save('e1', input({ clientId: 'c-00000002' }));
    const offline = jest.fn(async () => {
      throw new ApiError('No connection', 0);
    });
    expect((await box.flush('e1', offline)).waiting).toBe(2);
    expect(offline).toHaveBeenCalledTimes(1); // stops at the first "try later"
    const refuse = jest.fn(async () => {
      throw new ApiError('Please write the reason', 400);
    });
    await box.flush('e1', refuse);
    const all = await box.list();
    expect(all.every((w) => w.refused === 'Please write the reason')).toBe(true);
    const again = jest.fn(ok);
    await box.flush('e1', again);
    expect(again).not.toHaveBeenCalled();
  });
  test('another person\'s answers are never sent with yours', async () => {
    const box = createOutbox(memStore(), () => ist(TUE, '10:20'));
    await box.save('other', input());
    const send = jest.fn(ok);
    await box.flush('me', send);
    expect(send).not.toHaveBeenCalled();
    expect(await box.list()).toHaveLength(1);
  });
  test('a left-site event is answered on the same clientId (replaced, not duplicated)', async () => {
    const box = createOutbox(memStore(), () => ist(TUE, '15:00'));
    await box.save('e1', { clientId: 'left-0000001', kind: 'left_area', choice: null, eventAt: new Date(ist(TUE, '15:00')).toISOString() });
    expect(openLeftArea(await box.list(), 'e1')?.input.clientId).toBe('left-0000001');
    await box.save('e1', { clientId: 'left-0000001', kind: 'left_area', choice: 'official_work', reason: 'Bank', eventAt: new Date(ist(TUE, '15:00')).toISOString() });
    const all = await box.list();
    expect(all).toHaveLength(1);
    expect(all[0].input.choice).toBe('official_work');
    expect(openLeftArea(all, 'e1')).toBeNull();
  });
  test('too old to send → dropped', async () => {
    let now = ist(TUE, '10:00');
    const box = createOutbox(memStore(), () => now);
    await box.save('e1', input({ eventAt: new Date(now).toISOString() }));
    now += 3 * 24 * 3600_000;
    const send = jest.fn(ok);
    await box.flush('e1', send);
    expect(send).not.toHaveBeenCalled();
    expect(await box.list()).toEqual([]);
  });
});

describe('a ringing alarm opens only its own screen', () => {
  test('alarm data → /alarm with a checked kind and id', () => {
    expect(alarmTarget({ alarm: 'true', kind: 'clock_in' })).toBe('/alarm?kind=clock_in');
    expect(alarmTarget({ alarm: 'true', kind: 'left_area', cid: 'abcd-1234' })).toBe('/alarm?kind=left_area&cid=abcd-1234');
    expect(alarmTarget({ alarm: 'true', kind: 'left_area', cid: '../../x' })).toBe('/alarm?kind=left_area');
    expect(alarmTarget({ alarm: 'true', kind: 'rm -rf' })).toBeNull();
    expect(alarmTarget({ alarm: 'true', kind: 'clock_in', test: 'true' })).toBeNull();
    expect(alarmTarget({ kind: 'clock_in' })).toBeNull();
    expect(pushTarget({ alarm: 'true', kind: 'break_over', path: '/whatever' })).toBe('/alarm?kind=break_over');
    // a server push can't fake an alarm path
    expect(pushTarget({ path: '/alarm?kind=clock_in' })).toBeNull();
  });
});

describe('leaving the work site', () => {
  const ctx = { employeeId: 'e', date: TUE, state: 'in' as const, leftAreaOn: true, sites: [] };
  const now = ist(TUE, '15:00');
  test('rings only while clocked in, switched on, and not just rung', () => {
    expect(exitShouldRing(ctx, now, false)).toBe(true);
    expect(exitShouldRing({ ...ctx, state: 'break' }, now, false)).toBe(false);
    expect(exitShouldRing({ ...ctx, state: 'out' }, now, false)).toBe(false);
    expect(exitShouldRing({ ...ctx, leftAreaOn: false }, now, false)).toBe(false);
    expect(exitShouldRing(null, now, false)).toBe(false);
    expect(exitShouldRing(ctx, now, true)).toBe(false); // still inside another site
    expect(exitShouldRing({ ...ctx, lastExitAt: now - 60_000 }, now, false)).toBe(false);
    expect(exitShouldRing({ ...ctx, lastExitAt: now - EXIT_DEBOUNCE_MS - 1 }, now, false)).toBe(true);
  });
});

describe('"you left the work site" rings once per walk out', () => {
  const site = { id: 'w1', name: 'Showroom', lat: 9.98, lng: 76.29, radiusM: 150 };
  const ctx = { employeeId: 'e1', date: TUE, state: 'in' as const, leftAreaOn: true, sites: [site] };
  const now = ist(TUE, '15:00');
  test('a status refresh while outside keeps the last alarm time, so it does not ring again', () => {
    const saved = { ...ctx, lastExitAt: now - 60_000, watching: watchKey([site]) };
    const next = nextContext(saved, { ...ctx });
    expect(next).toEqual(saved);
    expect(exitShouldRing(next, now, false)).toBe(false);
  });
  test('another person, another day or sign-out starts clean', () => {
    const saved = { ...ctx, lastExitAt: now - 60_000 };
    expect(nextContext(saved, { ...ctx, employeeId: 'e2' })?.lastExitAt).toBeUndefined();
    expect(nextContext(saved, { ...ctx, date: '2026-12-02' })?.lastExitAt).toBeUndefined();
    expect(nextContext(saved, null)).toBeNull();
  });
  test('the watch is the same until a site moves or changes size', () => {
    expect(watchKey([site])).toBe(watchKey([{ ...site, name: 'New name' }]));
    expect(watchKey([site])).not.toBe(watchKey([{ ...site, radiusM: 200 }]));
  });
});

describe('a repeat ring does not stack a second alarm screen', () => {
  test('only the kind already in front is skipped', () => {
    const to = alarmTarget({ alarm: 'true', kind: 'break_over' });
    expect(alarmShowing(to)).toBe(false);
    const done = markAlarmShowing('break_over');
    expect(alarmShowing(to)).toBe(true);
    expect(alarmShowing({ pathname: '/alarm', params: { kind: 'clock_out' } })).toBe(false);
    expect(alarmShowing('/leave')).toBe(false);
    done();
    expect(alarmShowing(to)).toBe(false);
  });
});

describe('"Alarm" feature switch', () => {
  test('off → nothing scheduled (alarms already set are then cancelled)', () => {
    expect(ringsFor(status('none'), ist(TUE, '08:00')).length).toBeGreaterThan(0);
    expect(ringsToSchedule(false, status('none'), ist(TUE, '08:00'))).toEqual([]);
  });
  test('on → the usual alarms', () => {
    expect(ringsToSchedule(true, status('none'), ist(TUE, '08:00'))).toEqual(ringsFor(status('none'), ist(TUE, '08:00')));
  });
});
