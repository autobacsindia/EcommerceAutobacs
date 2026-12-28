/** Words for one day's detail, the exact paths each screen asks the server for, and where every notification opens. */
import { createHrApi } from '../src/api/hr';
import type { Http } from '../src/api/http';
import type { AttendanceDay, DayDetail, DayPunch } from '../src/api/types';
import { alarmAnswer, breakRows, decisionTitle, figureRows, noteText, placeText, punchLine } from '../src/lib/dayDetail';
import { dayChip } from '../src/lib/labels';
import { pushTarget } from '../src/push/routes';
import destinations from './fixtures/notificationDestinations.json';

const D = '2026-12-19';
const punch = (type: DayPunch['type'], hhmm: string, x: Partial<DayPunch> = {}): DayPunch => ({
  id: `${type}${hhmm}`, type, at: `${D}T${hhmm}:00+05:30`, status: 'accepted', offline: false, breakKind: null, place: { kind: 'site', name: 'Kochi' }, ...x,
});
const day = (x: Partial<AttendanceDay> = {}): AttendanceDay => ({
  date: D, status: 'present', firstIn: null, lastOut: null, workedMinutes: 0, breakMinutes: 0, lateMinutes: 0, isLate: false, overtimeMinutes: 0, autoClosed: false, needsReview: false, ...x,
});
const detail = (x: Partial<DayDetail> = {}): DayDetail => ({
  date: D, day: day(), note: null, shift: { name: 'S', start: '10:00', end: '19:00', graceMinutes: 10, breakAllowanceMinutes: 60 }, punches: [], corrections: [], leave: [], away: [], alarms: [], ...x,
});

describe('where a clock-in was made', () => {
  test('site, home, HR, system', () => {
    expect(placeText({ kind: 'site', name: 'Kochi' })).toBe('At Kochi');
    expect(placeText({ kind: 'home', name: '' })).toBe('From home');
    expect(placeText({ kind: 'hr', name: '' })).toBe('Added by HR');
    expect(placeText({ kind: 'something-new', name: '' })).toBe('');
  });
  test('offline and waiting-for-HR are said', () => {
    expect(punchLine(punch('in', '10:00', { offline: true, status: 'pending_review' }), true)).toBe('At Kochi · Sent later, phone was offline · Waiting for HR to check');
    expect(punchLine(punch('in', '10:00', { place: { kind: 'correction', name: '' } }), false)).not.toMatch(/your/);
  });
});

describe('breaks', () => {
  test('pairs, a break ended by clocking out, and one still open', () => {
    expect(breakRows([punch('in', '10:00'), punch('break_start', '13:00'), punch('break_end', '13:35'), punch('break_start', '17:00'), punch('out', '19:00')]).map((b) => b.minutes)).toEqual([35, 120]);
    expect(breakRows([punch('in', '10:00'), punch('break_start', '13:00')])).toEqual([expect.objectContaining({ to: null, minutes: null })]);
    expect(breakRows([punch('in', '10:00'), punch('out', '19:00')])).toEqual([]);
  });
});

describe('figures and notes', () => {
  test('only what applies; overtime says its state', () => {
    expect(figureRows(detail())).toEqual([]);
    const rows = figureRows(detail({ day: day({ isLate: true, lateMinutes: 25, overtimeMinutes: 60, overtimeApprovedMinutes: 30, overtimeStatus: 'approved' }) }));
    expect(rows.map((r) => r.label)).toEqual(['Late by', 'Overtime']);
    expect(rows[1].value).toMatch(/approved/);
  });
  test('an absent day before the first clock-in explains itself; an ordinary one does not', () => {
    expect(noteText({ note: 'before_first_punch' }, true)).toMatch(/ask HR/);
    expect(noteText({ note: null }, true)).toBeNull();
  });
  test('a day outside employment is "Not counted", never Absent', () => {
    expect(dayChip(day({ status: 'absent', outsideEmployment: true })).label).toBe('Not counted');
    expect(dayChip(day({ status: 'absent' })).label).toBe('Absent');
  });
  test('alarm answers and decisions', () => {
    expect(alarmAnswer(null)).toBe('Not answered');
    expect(alarmAnswer('late')).toBe('Running late');
    expect(decisionTitle({ step: 'head', decision: 'rejected', byName: 'Asha' })).toBe('Team head did not approve: Asha');
  });
});

test('the right server route for my day, someone else\'s day and each request', async () => {
  const paths: string[] = [];
  const http = { get: async (p: string) => (paths.push(p), { request: {} }) } as unknown as Http;
  const api = createHrApi({ http, isWeb: false, readFile: async () => new Uint8Array(), downloadPdf: async () => '', baseUrl: 'https://x' });
  await api.attendanceDay(D);
  await api.attendanceDay(D, 'a/b');
  await api.leaveRequest('l1');
  await api.onDutyRequest('o1');
  expect(paths).toEqual([`/hr/me/attendance/${D}`, `/hr/employees/a%2Fb/attendance/${D}`, '/hr/leave/l1', '/hr/on-duty/o1']);
});

describe('every notification the server sends opens something', () => {
  test.each(destinations.map((d) => [`${d.type} ${d.openPath ?? d.path}`, d] as const))('%s', (_, d) => {
    expect(pushTarget(d)).not.toBeNull();
    if (d.openPath) expect(pushTarget(d)).toBe(d.openPath);
    // An older server sends no openPath: the list screen still opens.
    expect(pushTarget({ path: d.path })).not.toBeNull();
  });
  test('an unknown or crafted openPath falls back to path', () => {
    for (const openPath of ['/day/../settings', '/request/other/1', 'https://evil.example', '/day/2026-12-19?x=1', 5]) {
      expect(pushTarget({ path: '/leave', openPath })).toBe('/leave');
    }
  });
});
