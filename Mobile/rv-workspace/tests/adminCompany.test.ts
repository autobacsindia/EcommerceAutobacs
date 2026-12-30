import { createAdminCompanyApi, createMockAdminCompanyApi, type StaffMember } from '../src/api/adminCompany';
import { ApiError, type Http } from '../src/api/http';
import { createMockSoupApi, createSoupApi, type SoupItem } from '../src/api/soup';
import {
  activityTeam, amountLine, feedOrderId, goodDay, hoursText, paidLabel, removeQuestion, roleBody, roleChanged, roleDraftOf, roleQuestion, toPayLine, waitText,
} from '../src/lib/adminCompany';
import { assignQuestion, nobodyHolds } from '../src/lib/delays';
import { accessFor } from '../src/lib/roles';
import { sectionsFor } from '../src/lib/sections';

const member = (over: Partial<StaffMember> = {}): StaffMember => ({ id: 'm1', name: 'Asha', email: '', phone: '', isHead: false, addedAt: '2026-01-01', ...over });

test('a day the server would refuse is never asked for', () => {
  expect(goodDay('2026-12-29', '2026-12-29')).toBe(true);
  for (const bad of ['2026-12-30', '2023-12-31', '29/12/2026', '']) expect(goodDay(bad, '2026-12-29')).toBe(false);
});

test('waits and amounts read as on RV web', () => {
  expect([waitText(35 * 60_000), hoursText(7), hoursText(47), hoursText(76)]).toEqual(['35 min', '7 h', '47 h', '3 d 4 h']);
  expect(amountLine({ amount: 1200 })).toBe('₹1,200');
  expect(amountLine({ amount: 1200, pending: 2 })).toBe('₹1,200 and 2 foreign bills');
  expect(toPayLine({ n: 1, amount: 500, onHold: 0 })).toBe('₹500');
  expect(toPayLine({ n: 1, amount: 500, onHold: 2, onHoldAmount: 90 })).toBe('₹500 · 2 on hold (₹90, not counted)');
  expect(paidLabel({ date: '2026-12-29', isToday: true, monthFrom: '2026-12-01', weekFrom: '' })).toBe('Paid this month');
  expect(paidLabel({ date: '2026-11-05', isToday: false, monthFrom: '2026-11-01', weekFrom: '' })).toMatch(/^Paid .*1 Nov.* to .*5 Nov/);
  expect([activityTeam('sales'), activityTeam('admin'), activityTeam(null)]).toEqual(['GTM', 'Admin', 'No team']);
});

test('only an order link in the activity list opens something', () => {
  expect(feedOrderId(`/admin/orders/${'a'.repeat(24)}`)).toBe('a'.repeat(24));
  for (const l of [null, '/admin/payments', '/admin/orders/x', `https://x.test/admin/orders/${'a'.repeat(24)}`]) expect(feedOrderId(l)).toBeNull();
});

describe('changing someone’s team or role', () => {
  const was = roleDraftOf(member({ subRole: 'lead' }), 'sales');
  test('only a GTM member sends a role inside the team', () => {
    expect(roleBody(was)).toEqual({ team: 'sales', isHead: false, subRole: 'lead' });
    expect(roleBody({ ...was, isHead: true })).toEqual({ team: 'sales', isHead: true });
    expect(roleBody({ ...was, team: 'accounts' })).toEqual({ team: 'accounts', isHead: false });
  });
  test('no change, no save', () => {
    expect(roleChanged(was, was)).toBe(false);
    expect(roleChanged({ ...was, subRole: 'support' }, was)).toBe(true);
    const acc = roleDraftOf(member(), 'accounts');
    expect(roleChanged({ ...acc, subRole: 'support' }, acc)).toBe(false);
  });
  test('the question says who, from what, to what, and that they are signed out', () => {
    expect(roleQuestion('Asha', { ...was, team: 'accounts', isHead: true }, was))
      .toBe('Change Asha from GTM lead to Accounts head? They will be signed out everywhere and sign in again with the new access. A team head can add and remove members.');
    expect(removeQuestion('Asha', 'GTM')).toMatch(/Asha from the GTM team.*signed out at once/);
  });
});

test('the requests are RV web’s, and no password is ever asked for', async () => {
  const calls: unknown[] = [];
  const team = { team: 'sales', teamLabel: 'GTM', canManage: true, invites: [], members: [{ ...member(), canViewPassword: true }] };
  const on = (m: string) => async (path: string, body?: unknown) => { calls.push(body === undefined ? [m, path] : [m, path, body]); return path.startsWith('/staff/team') ? team : {}; };
  const http = { get: on('GET'), post: on('POST'), put: on('PUT') } as unknown as Http;
  const api = createAdminCompanyApi(http);
  await api.overview();
  await api.overview('2026-12-01');
  await api.waiting();
  await api.performance('90');
  await api.timeline('o1');
  await api.revenue('all');
  expect((await api.staffTeam('sales')).members[0]).not.toHaveProperty('canViewPassword');
  await api.setRole('m1', { team: 'hr', isHead: false });
  await api.removeStaff('m1');
  await createSoupApi(http).assign('order:1', 'u1');
  expect(calls).toEqual([
    ['GET', '/admin/overview'], ['GET', '/admin/overview?date=2026-12-01'],
    ['GET', '/admin/team-activity/waiting'], ['GET', '/admin/team-activity/performance?days=90'], ['GET', '/admin/team-activity/orders/o1'],
    ['GET', '/admin/revenue?period=all'], ['GET', '/staff/team?team=sales'],
    ['PUT', '/staff/members/m1', { team: 'hr', isHead: false }], ['POST', '/staff/members/m1/deactivate', {}],
    ['POST', '/staff/hot-soup/assign', { key: 'order:1', user: 'u1' }],
  ]);
  expect(JSON.stringify(calls)).not.toMatch(/password/i);
});

test('a refusal reaches the screen in the server’s words', async () => {
  const http = { put: async () => { throw new ApiError('Staff member not found.', 404); } } as unknown as Http;
  await expect(createAdminCompanyApi(http).setRole('x', { team: 'hr', isHead: false })).rejects.toThrow('Staff member not found.');
  await expect(createMockAdminCompanyApi().removeStaff('x')).rejects.toThrow('Staff member not found.');
});

describe('hot soup nobody holds', () => {
  const item = (owner: Partial<NonNullable<SoupItem['owner']>>) => ({ owner: { id: null, name: '', team: '', source: 'unassigned', ...owner } }) as SoupItem;
  test('a person, a team and "Admin to act" are holders', () => {
    expect(nobodyHolds(item({}))).toBe(true);
    for (const o of [{ id: 'u1', source: 'moved' }, { source: 'team', team: 'sales' }, { source: 'admin_to_act' }]) expect(nobodyHolds(item(o))).toBe(false);
    expect(nobodyHolds({})).toBe(false);
  });
  test('the question names the item and the person', () => {
    expect(assignQuestion({ ref: 'AB-1', title: 'Mat', stageLabel: 'Packing' }, 'Asha')).toMatch(/^Give AB-1 \(Packing\) to Asha\?/);
  });
  test('given once; the second is refused and the item has left the list', async () => {
    const api = createMockSoupApi();
    expect((await api.board({ holder: 'unassigned' })).items).toHaveLength(1);
    await api.assign('k1', 'a'.repeat(24));
    await expect(api.assign('k1', 'a'.repeat(24))).rejects.toMatchObject({ status: 409 });
    expect(await api.board({ holder: 'unassigned' })).toMatchObject({ unassigned: 0, items: [] });
  });
});

test('the admin alone has these pages in the menu', () => {
  const ids = ['overview', 'team-activity', 'staff-teams', 'revenue', 'reels', 'press'];
  const has = (me: Parameters<typeof accessFor>[0] & object) => sectionsFor(accessFor(me), me).map((s) => s.id).filter((id) => ids.includes(id)).sort();
  expect(has({ role: 'admin', staff: null })).toEqual([...ids].sort());
  for (const team of ['sales', 'marketing', 'accounts', 'hr'] as const) {
    expect(has({ role: 'staff', staff: { team, teamLabel: team, isHead: true, gtmRole: null, roleLabel: '', canSell: true } } as never)).toEqual([]);
  }
});
