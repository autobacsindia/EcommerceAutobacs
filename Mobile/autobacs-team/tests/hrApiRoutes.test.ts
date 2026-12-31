/**
 * The RV Team additions talk to existing /hr routes with the exact words
 * those routes expect (the corrections/punch routes do NOT speak 'approved').
 */
import { createHrApi } from '../src/api/hr';
import type { Http } from '../src/api/http';
import { joinPages } from '../src/lib/pages';

function fakeHttp(reply: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const rec = (method: string) => async (path: string, body?: unknown) => {
    calls.push({ method, path, body });
    return reply;
  };
  const http = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), del: rec('DELETE') } as unknown as Http;
  return { http, calls };
}

const make = (reply?: unknown) => {
  const f = fakeHttp(reply);
  return { api: createHrApi({ http: f.http, isWeb: false, readFile: async () => new Uint8Array([1, 2, 3]), downloadPdf: async () => '', baseUrl: 'https://x/api/v1' }), calls: f.calls };
};

describe('face check challenge', () => {
  test('set-up asks for the three-photo check; a punch does not', async () => {
    const { api, calls } = make({ challenge: { challengeId: 'c', action: 'turn_left', purpose: 'enrol', mode: 'poses', expiresAt: 'x' } });
    expect((await api.challenge('enrol')).mode).toBe('poses');
    await api.challenge('punch');
    await api.challenge('offline');
    expect(calls).toEqual([
      { method: 'POST', path: '/hr/me/face/challenge', body: { purpose: 'enrol', poses: true } },
      { method: 'POST', path: '/hr/me/face/challenge', body: { purpose: 'punch', poses: false } },
      { method: 'POST', path: '/hr/me/face/challenge', body: { purpose: 'offline', poses: false } },
    ]);
  });
});

describe('face-check queue (HR)', () => {
  test('approve → accept, reject → reject, id is URL-encoded', async () => {
    const { api, calls } = make();
    await api.decidePunch('a/b', 'approved', '');
    await api.decidePunch('p1', 'rejected', 'not him');
    expect(calls).toEqual([
      { method: 'POST', path: '/hr/punches/a%2Fb/decide', body: { decision: 'accept', note: '' } },
      { method: 'POST', path: '/hr/punches/p1/decide', body: { decision: 'reject', note: 'not him' } },
    ]);
  });
  test('the list is bounded and a missing items array reads as empty', async () => {
    const { api, calls } = make({});
    expect(await api.reviewPunches()).toEqual({ items: [], nextCursor: null });
    expect(calls[0].path).toBe('/hr/punches/review?limit=50');
  });
  test('photo link route', async () => {
    const { api, calls } = make({ url: 'https://signed' });
    expect(await api.reviewPhoto('p1')).toEqual({ url: 'https://signed' });
    expect(calls[0]).toEqual({ method: 'GET', path: '/hr/punches/p1/photo', body: undefined });
  });
});

describe('my fix-day requests', () => {
  test('cancel posts to my own route and returns the server row', async () => {
    const row = { id: 'c1', status: 'cancelled' };
    const { api, calls } = make({ correction: row });
    expect(await api.cancelCorrection('c1')).toBe(row);
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/hr/me/corrections/c1/cancel' });
  });
});

describe('my salary', () => {
  test('reads /hr/me/salary, newest first as served', async () => {
    const items = [{ id: 's2', effectiveFrom: '2026-10' }, { id: 's1', effectiveFrom: '2026-04' }];
    const { api, calls } = make({ items, nextCursor: '2026-04' });
    expect(await api.mySalary()).toEqual({ items, nextCursor: '2026-04' });
    expect(calls[0].path).toBe('/hr/me/salary?limit=5');
  });
});

describe('remove my face data', () => {
  test('DELETEs my own face route (no id) and returns the new status', async () => {
    const face = { status: 'withdrawn', consentVersion: null, consentCurrent: false, currentConsentVersion: 'v1', enrolledAt: null };
    const { api, calls } = make({ face });
    expect(await api.withdrawFace()).toBe(face);
    expect(calls).toEqual([{ method: 'DELETE', path: '/hr/me/face', body: undefined }]);
  });
});

describe('leave early', () => {
  test('ask, cancel, inbox and decide hit the early-leave routes', async () => {
    const { api, calls } = make({ request: { id: 'e1' }, items: [], options: { ok: true } });
    expect(await api.earlyLeaveOptions('2027-01-04')).toEqual({ ok: true });
    await api.applyEarlyLeave({ clientRequestId: 'c-12345678', date: '2027-01-04', leaveAt: '15:30', reason: 'Bank' });
    await api.cancelEarlyLeave('a/b');
    await api.earlyLeaveInbox();
    await api.decideEarlyLeave('e1', 'rejected', 'Busy', 3);
    await api.earlyLeaveRequest('e1');
    expect(calls).toEqual([
      { method: 'GET', path: '/hr/me/early-leave/options?date=2027-01-04', body: undefined },
      { method: 'POST', path: '/hr/me/early-leave', body: { clientRequestId: 'c-12345678', date: '2027-01-04', leaveAt: '15:30', reason: 'Bank' } },
      { method: 'POST', path: '/hr/me/early-leave/a%2Fb/cancel', body: undefined },
      { method: 'GET', path: '/hr/early-leave/inbox?limit=50', body: undefined },
      { method: 'POST', path: '/hr/early-leave/e1/decide', body: { decision: 'rejected', note: 'Busy', rev: 3 } },
      { method: 'GET', path: '/hr/early-leave/e1', body: undefined },
    ]);
  });
});

describe('on-duty', () => {
  test('ask, cancel, inbox and decide hit the on-duty routes with the server words', async () => {
    const { api, calls } = make({ request: { id: 'od1' }, items: [] });
    await api.applyOnDuty({ clientRequestId: 'c-12345678', kind: 'work_from_home', from: '2026-12-04', to: '2026-12-04', session: 'first_half', reason: 'Install' });
    await api.cancelOnDuty('a/b');
    expect(await api.onDutyInbox()).toEqual({ items: [], nextCursor: null });
    await api.decideOnDuty('od1', 'approved', '', 3);
    await api.myOnDuty();
    expect(calls).toEqual([
      { method: 'POST', path: '/hr/me/on-duty', body: { clientRequestId: 'c-12345678', kind: 'work_from_home', from: '2026-12-04', to: '2026-12-04', session: 'first_half', reason: 'Install' } },
      { method: 'POST', path: '/hr/me/on-duty/a%2Fb/cancel', body: undefined },
      { method: 'GET', path: '/hr/on-duty/inbox?limit=50', body: undefined },
      { method: 'POST', path: '/hr/on-duty/od1/decide', body: { decision: 'approved', note: '', rev: 3 } },
      { method: 'GET', path: '/hr/me/on-duty?limit=20', body: undefined },
    ]);
  });
});

describe('comp-off', () => {
  test('reads my comp-off; a sparse answer gets safe defaults', async () => {
    const { api, calls } = make({ enabled: true });
    expect(await api.myCompOff()).toEqual({ enabled: true, leaveType: undefined, expiryDays: 60, balance: 0, pending: 0, available: 0, credits: [] });
    expect(calls).toEqual([{ method: 'GET', path: '/hr/me/comp-off', body: undefined }]);
  });
});

describe('approval lists are read page by page', () => {
  test('each passes the server cursor on, encoded', async () => {
    const { api, calls } = make({ items: [], nextCursor: null });
    await api.leaveInbox('a+b');
    await api.onDutyInbox('a+b');
    await api.pendingCorrections('a+b');
    await api.reviewPunches('a+b');
    expect(calls.map((c) => c.path)).toEqual([
      '/hr/leave/inbox?limit=50&cursor=a%2Bb', '/hr/on-duty/inbox?limit=50&cursor=a%2Bb',
      '/hr/corrections?status=pending&limit=50&cursor=a%2Bb', '/hr/punches/review?limit=50&cursor=a%2Bb',
    ]);
  });
  test('a certificate opens through the document route, by its document id', async () => {
    const { api, calls } = make({ url: 'https://signed' });
    await api.documentUrl('d/1');
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/hr/documents/d%2F1/url' });
  });
});

describe('joined pages', () => {
  test('a row that moved between two loads is shown once', () => {
    expect(joinPages([{ items: [{ id: 'a' }, { id: 'b' }] }, { items: [{ id: 'b' }, { id: 'c' }] }, {}]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(joinPages(undefined)).toEqual([]);
  });
});
