/** Delays and hot soup: the server's lists asked for the right way, and RV web's words. */
import { ApiError, type Http } from '../src/api/http';
import { createSoupApi } from '../src/api/soup';
import { createTeamsApi, teamPaths, type DelayItem } from '../src/api/teams';
import { canExplainHere, delayFacts, delayWhen, heldLine, isPerson, officeTime, soupHolder, summaryTime } from '../src/lib/delays';
import { filterQuery, listFilters } from '../src/lib/listFilters';
import { trendByDay } from '../src/lib/soupTrend';

const teams = [{ value: 'operations', label: 'Operations' }];

test('team list, one person and their next page', () => {
  expect(teamPaths.delayPeople(null, { team: 'operations', control: 'inside' })).toBe('/staff/delays?team=operations&control=inside');
  expect(teamPaths.personDelays('p 1', 'c1', { bucket: 'late', from: '2026-12-01' })).toBe('/staff/delays/people/p%201?bucket=late&from=2026-12-01&cursor=c1');
});

test('a head is offered no team choice, so none can be sent', () => {
  expect(listFilters.delayPeople([]).map((d) => d.key)).not.toContain('team');
  expect(filterQuery(listFilters.soupBoard([]), { team: 'accounts', subject: 'order' }, '')).toEqual({ subject: 'order' });
  expect(filterQuery(listFilters.soupBoard(teams), { team: 'unassigned' }, '')).toEqual({ team: 'unassigned' });
});

test('mark done sends the version on screen; a refusal is passed on', async () => {
  const calls: unknown[] = [];
  const ok = createTeamsApi({ isWeb: false, http: { patch: async (p: string, b: unknown) => { calls.push([p, b]); return {}; } } as unknown as Http });
  await ok.finishTask({ id: 't1', rev: 4 });
  expect(calls).toEqual([['/staff/tasks/t1', { rev: 4, status: 'done' }]]);
  const no = createTeamsApi({ isWeb: false, http: { patch: async () => { throw new ApiError('Someone changed this task.', 409); } } as unknown as Http });
  await expect(no.finishTask({ id: 't1', rev: 4 })).rejects.toThrow('Someone changed this task.');
});

test('a parcel can be explained from the list only when late by date and no follow-up is planned', () => {
  const d = { kind: 'parcel', etaDay: '2026-12-20', shipmentId: 's1', order: { id: 'o1', number: 'A' }, bucket: 'late', minutesLate: 540 } as DelayItem;
  expect(canExplainHere(d)).toBe(true);
  expect(canExplainHere({ ...d, nextFollowUp: '2026-12-30' })).toBe(false);
  expect(canExplainHere({ ...d, etaDay: null })).toBe(false);
  expect(canExplainHere({ ...d, kind: 'task' })).toBe(false);
  expect(delayWhen(d)).toBe('1 day 1h late (office time)');
  expect(delayFacts({ ...d, reason: { label: 'x', control: 'outside' }, flags: { noEta: true } })).toEqual(['Outside our control', 'No expected delivery date']);
});

test('hot soup: board, trend and the follow-up time go to the server', async () => {
  const calls: unknown[] = [];
  const api = createSoupApi({ get: async (p: string) => { calls.push(p); return {}; }, post: async (p: string, b: unknown) => { calls.push([p, b]); return {}; } } as unknown as Http);
  await api.board({ heat: 'hot' }, 'c1');
  await api.trend('30');
  await api.giveReason('d1', { code: 'other', note: 'x', nextAt: '2026-12-30T04:30:00.000Z' });
  expect(calls).toEqual(['/staff/hot-soup/board?heat=hot&limit=60&cursor=c1', '/staff/hot-soup/trend?days=30', ['/staff/hot-soup/d1/reason', { code: 'other', note: 'x', nextAt: '2026-12-30T04:30:00.000Z' }]]);
});

test('soup words', () => {
  expect(summaryTime(1050)).toBe('5:30 pm');
  expect(summaryTime('17:30')).toBe('5:30 pm');
  expect([45, 200, 480, 1030].map(officeTime)).toEqual(['45m', '3h 20m', '1 day', '2 days 1h']);
  expect(heldLine({ heldMin: 420, pct: 130, late: true, dueAt: '2026-01-01T06:00:00Z' })).toMatch(/^Held 7h · 130% of its time · was due /);
  expect(soupHolder({ id: null, name: 'Admins', team: '', source: 'admins' })).toBe('Unassigned');
  expect(soupHolder({ id: null, name: '', team: 'sales', source: 'team' })).toBe('GTM team');
  expect(soupHolder({ id: null, name: '', team: '', source: 'admin_to_act' })).toBe('Admin to act');
  expect(['team:sales', 'unassigned', 'a'.repeat(24)].map(isPerson)).toEqual([false, false, true]);
});

test('the trend shows days, one line each', () => {
  expect(trendByDay([{ day: 'd1', subject: 'order', late: 2, stillOpen: 1 }, { day: 'd1', subject: 'task', late: 1, stillOpen: 0 }, { day: 'd2', subject: 'task', late: 1, stillOpen: 1 }]))
    .toEqual([{ day: 'd1', late: 3, stillOpen: 1 }, { day: 'd2', late: 1, stillOpen: 1 }]);
});
