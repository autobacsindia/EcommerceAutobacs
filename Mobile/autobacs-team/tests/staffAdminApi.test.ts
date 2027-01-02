/** HR's actions talk to the existing /hr routes with the exact words those routes expect. */
import { createStaffAdminApi } from '../src/api/staffAdmin';
import { ApiError, type Http } from '../src/api/http';
import { staffListQuery } from '../src/api/hr';

type Call = { method: string; path: string; body?: unknown };
function make(reply: unknown = {}, isWeb = false) {
  const calls: Call[] = [];
  const rec = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); if (reply instanceof Error) throw reply; return reply; };
  const http = {
    get: rec('GET'), post: rec('POST'), put: rec('PUT'), patch: rec('PATCH'), del: rec('DELETE'), upload: rec('UPLOAD'),
    request: async (path: string, o: { method: string; form: FormData }) => { calls.push({ method: o.method, path, body: o.form }); return reply; },
  } as unknown as Http;
  return { api: createStaffAdminApi({ http, isWeb, readFile: async () => new Uint8Array([1]) }), calls };
}

describe('login, phones, face, checklist', () => {
  test('a login change carries the version on screen; null unlinks', async () => {
    const { api, calls } = make({ employee: { id: 'e1', rev: 4 }, login: null });
    await api.setLogin('e/1', 3, 'u1');
    await api.setLogin('e1', 4, null);
    expect(calls).toEqual([
      { method: 'PUT', path: '/hr/employees/e%2F1/login', body: { user: 'u1', rev: 3 } },
      { method: 'PUT', path: '/hr/employees/e1/login', body: { user: null, rev: 4 } },
    ]);
  });
  test('approve a phone, allow a new face, tick the checklist', async () => {
    const { api, calls } = make({ face: { status: 'reenrol_allowed' }, employee: { id: 'e1' } });
    await api.approveDevice('e1', 'd/2');
    expect((await api.allowFaceAgain('e1')).status).toBe('reenrol_allowed');
    await api.setOnboarding('e1', 'login', true);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /hr/employees/e1/devices/d%2F2/approve', 'POST /hr/employees/e1/face/allow-reenrol', 'PUT /hr/employees/e1/onboarding/login',
    ]);
    expect(calls[2].body).toEqual({ done: true });
  });
  test('a refusal reaches the screen in the server’s words', async () => {
    const { api } = make(new ApiError('This login is already linked to Ravi (AB-2)', 409));
    await expect(api.setLogin('e1', 1, 'u1')).rejects.toThrow('already linked to Ravi');
  });
});

describe('attendance, leave and home days for someone', () => {
  test('routes and bodies', async () => {
    const { api, calls } = make({ request: { id: 'r1' }, items: [{ id: 'cl', active: true }, { id: 'old', active: false }] });
    const punch = { clientPunchId: 'p-12345678', type: 'in' as const, date: '2026-12-29', at: '2026-12-29T04:30:00.000Z', note: 'site' };
    await api.addPunch('e1', punch);
    // Switched-off types are not offered.
    expect((await api.leaveTypes()).map((t) => t.id)).toEqual(['cl']);
    await api.adjustLeave('e1', { leaveType: 'cl', year: 2026, deltaHalfDays: -4, reason: 'mistake', clientRequestId: 'a-12345678' });
    await api.cancelLeave('l/1', 'by mistake');
    await api.away('e1', 'c+1');
    await api.cancelAway('o1', 'by mistake');
    expect(calls).toEqual([
      { method: 'POST', path: '/hr/employees/e1/punches', body: punch },
      { method: 'GET', path: '/hr/leave-types', body: undefined },
      { method: 'POST', path: '/hr/employees/e1/leave/adjust', body: { leaveType: 'cl', year: 2026, deltaHalfDays: -4, reason: 'mistake', clientRequestId: 'a-12345678' } },
      { method: 'POST', path: '/hr/leave/l%2F1/cancel', body: { reason: 'by mistake' } },
      { method: 'GET', path: '/hr/employees/e1/on-duty?limit=20&cursor=c%2B1', body: undefined },
      { method: 'POST', path: '/hr/on-duty/o1/cancel', body: { reason: 'by mistake' } },
    ]);
  });
});

describe('the staff list filter', () => {
  test('"Current" is the server’s own default; the others are named', () => {
    expect(staffListQuery({ status: 'current' })).toBe('limit=25');
    expect(staffListQuery({ status: 'exited', team: 'hr' }, 'c1')).toBe('team=hr&status=exited&limit=25&cursor=c1');
  });
});

describe('everyone', () => {
  test('home days are asked for; lists carry team and cursor', async () => {
    const { api, calls } = make({ date: '2026-12-29' });
    await api.holidays(2026);
    expect(await api.todayBoard('hr', 'c')).toEqual({ date: '2026-12-29', items: [], nextCursor: null });
    await api.alarmAnswers('2026-12-29', '');
    expect(await api.compOffBalances()).toEqual({ enabled: false, items: [] });
    await api.history(null);
    await api.history('e1', 'c');
    expect(calls.map((c) => c.path)).toEqual([
      '/hr/holidays?year=2026&home=true', '/hr/attendance/today?limit=25&team=hr&cursor=c', '/hr/attendance-reasons?date=2026-12-29&limit=25', '/hr/comp-off/balances',
      '/hr/history?limit=25', '/hr/history?limit=25&employee=e1&cursor=c',
    ]);
  });
});

describe('announcements and documents', () => {
  const input = { title: 'T', body: 'B', pinned: true, audience: { mode: 'teams' as const, teams: ['hr'] }, file: null };
  test('a new notice and an edit send the same form; only an edit can remove the file', async () => {
    const { api, calls } = make({ announcement: { id: 'n1' } });
    await api.createAnnouncement(input);
    await api.updateAnnouncement('n1', { ...input, removeAttachment: true });
    await api.archiveAnnouncement('n1', true);
    await api.archiveAnnouncement('n1', false);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['UPLOAD /hr/announcements', 'PATCH /hr/announcements/n1', 'POST /hr/announcements/n1/archive', 'POST /hr/announcements/n1/restore']);
    const form = calls[1].body as FormData;
    expect(form.get('audience')).toBe('{"mode":"teams","teams":["hr"]}');
    expect(form.get('pinned')).toBe('true');
    expect(form.get('removeAttachment')).toBe('true');
    expect((calls[0].body as FormData).get('removeAttachment')).toBeNull();
  });
  test('a document goes to the person’s own private route with its kind', async () => {
    const { api, calls } = make({ document: { id: 'd1' } });
    const append = jest.spyOn(FormData.prototype, 'append').mockImplementation(() => undefined);
    await api.uploadDocument('e1', 'pan', 'front', { uri: 'file:///x.jpg', name: 'x.jpg', mimeType: 'image/jpeg' });
    expect(calls[0]).toMatchObject({ method: 'UPLOAD', path: '/hr/employees/e1/documents' });
    expect(append.mock.calls.map((c) => c[0])).toEqual(['kind', 'note', 'file']);
    append.mockRestore();
  });
});
