/** Logins, day corrections and alerts use the Staff Panel's own routes, with the exact words they expect. */
import { createControlApi } from '../src/api/control';
import type { Http } from '../src/api/http';

function make(reply: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const rec = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return reply; };
  return { api: createControlApi({ get: rec('GET'), post: rec('POST'), put: rec('PUT') } as unknown as Http), calls };
}
const place = { team: 'operations', isHead: false };

test('logins: list, change, password, pause, give back', async () => {
  const { api, calls } = make({});
  expect(await api.logins('removed')).toEqual([]);
  await api.editLogin('u/1', { name: 'Test', phone: '9', username: 'test.one', ...place });
  await api.setPassword('u1', 'made-up-pass');
  await api.loginAction('u1', 'sign-out', '');
  await api.placeLogin('u1', 'restore', { ...place, password: 'made-up-pass', reason: 'back' });
  expect(calls).toEqual([
    { method: 'GET', path: '/staff/logins?state=removed', body: undefined },
    { method: 'PUT', path: '/staff/members/u%2F1', body: { name: 'Test', phone: '9', username: 'test.one', ...place } },
    { method: 'POST', path: '/staff/members/u1/password', body: { password: 'made-up-pass' } },
    { method: 'POST', path: '/staff/members/u1/sign-out', body: { reason: '' } },
    { method: 'POST', path: '/staff/members/u1/restore', body: { ...place, password: 'made-up-pass', reason: 'back' } },
  ]);
});

test('a person: new login, day correction, several people, alerts, came back', async () => {
  const { api, calls } = make({ employee: { id: 'e1' }, alerts: { clock: true }, saved: [], failed: [] });
  const login = { username: 'test.one', password: 'made-up-pass', phone: '9', rev: 3, ...place };
  const edit = { changes: [{ id: 'p1', remove: true as const }], reason: 'twice', clientEditId: 'c-12345678' };
  await api.createLogin('e1', login);
  await api.editDay('e1', '2027-01-01', edit);
  await api.setupMany(['e1', 'e2'], { shift: null, shiftFrom: '2027-01-04' }, '');
  await api.setAlerts('e1', { clock: true });
  await api.rejoin('e1', '2027-01-04', 'joined again');
  expect(calls).toEqual([
    { method: 'POST', path: '/hr/employees/e1/login', body: login },
    { method: 'PUT', path: '/hr/employees/e1/attendance/2027-01-01', body: edit },
    { method: 'POST', path: '/hr/employees/attendance-setup', body: { employeeIds: ['e1', 'e2'], set: { shift: null, shiftFrom: '2027-01-04' }, reason: '' } },
    { method: 'PUT', path: '/hr/employees/e1/alerts', body: { clock: true } },
    { method: 'POST', path: '/hr/employees/e1/rejoin', body: { rejoinDate: '2027-01-04', reason: 'joined again' } },
  ]);
});
