/** Opening the app with no signal: the phone's copy lets staff clock in, and never outlives a sign-out or hides a real refusal. */
import { ApiError } from '../src/api/http';
import type { AttendanceStatus, Employee } from '../src/api/types';
import { createOfflineCopy } from '../src/auth/offlineCopy';

const at = (iso: string) => () => Date.parse(iso);
const NOW = '2026-12-01T09:00:00+05:30';
const offline = async (): Promise<never> => { throw new ApiError('No internet', 0, 'OFFLINE'); };
const me = { id: 'e1', employeeCode: 'AB-1', status: 'active', name: 'Demo', designation: 'Fitter', team: 'service', joinDate: null, phone: '90000', bank: { holderName: 'Demo', accountLast4: '4821', ifsc: 'X', hasUpi: true } } as Employee;
const status = (date: string, state: AttendanceStatus['today']['state'], shift = { start: '10:00', end: '18:00' }) => ({
  date, workFromHome: 'full', anywhereAllowed: true, shift, sites: [], today: { state, allowedTypes: [], punches: [], day: null },
}) as unknown as AttendanceStatus;
const setup = (now = NOW) => {
  const files = new Map<string, unknown>();
  const store = { read: async <T,>(k: string) => (files.get(k) ?? null) as T | null, write: async (k: string, v: unknown) => void files.set(k, v) };
  return { files, copy: createOfflineCopy(store, at(now)) };
};

test('who is signed in is known offline, without bank, phone or address on the phone', async () => {
  const { copy, files } = setup();
  await copy.employee(async () => me);
  expect(JSON.stringify([...files.values()])).not.toMatch(/4821|90000/);
  expect(await copy.employee(offline)).toMatchObject({ id: 'e1', name: 'Demo', offlineCopy: true });
});

test('a real answer from the server is never replaced by the copy', async () => {
  const { copy } = setup();
  await copy.employee(async () => me);
  const refused = async (): Promise<never> => { throw new ApiError('No profile', 404); };
  await expect(copy.employee(refused)).rejects.toMatchObject({ status: 404 });
});

test('nothing saved, or signed out: the error shows as before', async () => {
  const { copy } = setup();
  await expect(copy.employee(offline)).rejects.toMatchObject({ code: 'OFFLINE' });
  await copy.employee(async () => me);
  await copy.status(async () => status('2026-12-01', 'in'), false);
  await copy.clear();
  await expect(copy.employee(offline)).rejects.toMatchObject({ code: 'OFFLINE' });
  await expect(copy.status(offline, false)).rejects.toMatchObject({ code: 'OFFLINE' });
});

test('the status: same day as it was; a newer one on screen is kept', async () => {
  const { copy } = setup();
  await copy.status(async () => status('2026-12-01', 'in'), false);
  expect((await copy.status(offline, false)).today.state).toBe('in');
  await expect(copy.status(offline, true)).rejects.toMatchObject({ code: 'OFFLINE' });
});

test('the next morning offers Clock in, and yesterday\'s home day is over', async () => {
  const { copy } = setup('2026-12-02T09:30:00+05:30');
  await copy.status(async () => status('2026-12-01', 'in'), false);
  expect(await copy.status(offline, false)).toMatchObject({ date: '2026-12-02', workFromHome: null, anywhereAllowed: false, today: { state: 'none', allowedTypes: ['in'] } });
});

test('a night shift still running after midnight stays open', async () => {
  const { copy } = setup('2026-12-02T01:00:00+05:30');
  await copy.status(async () => status('2026-12-01', 'in', { start: '22:00', end: '06:00' }), false);
  expect(await copy.status(offline, false)).toMatchObject({ date: '2026-12-01', today: { state: 'in' } });
});
