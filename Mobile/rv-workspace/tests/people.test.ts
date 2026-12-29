import { canChangeOwnPassword, canRemoveMember, dayWithYear, filterMembers, isEmail, isIndianMobile, isUsername, memberRoles, passwordProblem, profileBody, timeOnTeam, toProfileForm, type MemberSort } from '../src/lib/people';
import { createPeopleApi, type Member, type MyProfile } from '../src/api/people';
import type { Http } from '../src/api/http';

const profile: MyProfile = {
  name: 'Asha', email: 'asha@example.test', phone: '9800000011', role: 'staff', teamLabel: 'GTM', avatar: { url: '' },
  profile: { jobTitle: 'Lead', dateOfBirth: '1996-04-12', emergencyContact: { name: '', phone: '' }, bio: '' },
};

describe('my profile', () => {
  test('the body never carries email, team or role', () => {
    const body = profileBody(toProfileForm(profile));
    expect(body).toEqual({ name: 'Asha', phone: '9800000011', profile: { jobTitle: 'Lead', dateOfBirth: '1996-04-12', emergencyContact: null, bio: '' } });
    expect(JSON.stringify(body)).not.toMatch(/email|team|role/);
  });
  test('an emergency contact is sent when either part is filled', () => {
    expect(profileBody({ ...toProfileForm(profile), ecPhone: '98400' }).profile.emergencyContact).toEqual({ name: '', phone: '98400' });
  });
});

describe('change password', () => {
  test('only for staff with their own email login', () => {
    expect(canChangeOwnPassword({ role: 'staff', username: null })).toBe(true);
    expect(canChangeOwnPassword({ role: 'staff' })).toBe(true);
    expect(canChangeOwnPassword({ role: 'staff', username: 'asha.gtm' })).toBe(false);
    expect(canChangeOwnPassword({ role: 'admin', username: null })).toBe(false);
  });
  test('the web form\'s checks', () => {
    expect(passwordProblem('', 'abcdefgh', 'abcdefgh')).toMatch(/current/);
    expect(passwordProblem('old', 'short', 'short')).toMatch(/8 to 72/);
    expect(passwordProblem('old', 'a'.repeat(73), 'a'.repeat(73))).toMatch(/8 to 72/);
    expect(passwordProblem('old', 'abcdefgh', 'abcdefgX')).toBe('The two new passwords do not match.');
    expect(passwordProblem('old', 'abcdefgh', 'abcdefgh')).toBe('');
  });
  test('sends exactly what RV web sends, and nothing is kept', async () => {
    const calls: [string, unknown][] = [];
    const http = { post: async (path: string, body: unknown) => { calls.push([path, body]); return {}; } } as unknown as Http;
    const api = createPeopleApi({ http, isWeb: false });
    await expect(api.changePassword('old-one', 'new-secret-1')).resolves.toBeUndefined();
    expect(calls).toEqual([['/staff/password', { currentPassword: 'old-one', newPassword: 'new-secret-1' }]]);
  });
});

describe('my team', () => {
  const m = (over: Partial<Member>): Member => ({ id: 'a', name: 'A', email: '', phone: '', isHead: false, addedAt: '2026-01-01T00:00:00Z', ...over });
  test('Remove: only a manager, never yourself, a head never another head', () => {
    expect(canRemoveMember(false, m({ id: 'x' }), 'me', false)).toBe(false);
    expect(canRemoveMember(true, m({ id: 'me' }), 'me', false)).toBe(false);
    expect(canRemoveMember(true, m({ id: 'x', isHead: true }), 'me', false)).toBe(false);
    expect(canRemoveMember(true, m({ id: 'x', isHead: true }), 'me', true)).toBe(true);
    expect(canRemoveMember(true, m({ id: 'x' }), 'me', false)).toBe(true);
  });
  test('search: every word, in name / login / email / mobile; sorted by name', () => {
    const list = [m({ id: '1', name: 'Zara Khan', username: 'zara.gtm' }), m({ id: '2', name: 'Asha Pillai', email: 'asha@example.test', phone: '9800000011' })];
    expect(filterMembers(list, '').map((x) => x.id)).toEqual(['2', '1']);
    expect(filterMembers(list, 'zara gtm').map((x) => x.id)).toEqual(['1']);
    expect(filterMembers(list, '98000 asha').map((x) => x.id)).toEqual(['2']);
    expect(filterMembers(list, 'nobody')).toEqual([]);
  });
  test('role filter and sort, as on RV web; no role label reads as Member', () => {
    const list = [
      m({ id: '1', name: 'Zara', roleLabel: 'Lead', addedAt: '2026-01-01T00:00:00Z' }), m({ id: '2', name: 'Asha', roleLabel: null, addedAt: '2026-03-01T00:00:00Z' }),
      m({ id: '3', name: 'Binu', roleLabel: 'Lead', addedAt: '2026-02-01T00:00:00Z' }),
    ];
    const ids = (...a: [string, string?, MemberSort?]) => filterMembers(list, ...a).map((x) => x.id);
    expect(memberRoles(list)).toEqual(['Lead', 'Member']);
    expect(ids('', 'Lead')).toEqual(['3', '1']);
    expect(ids('', 'Member')).toEqual(['2']);
    expect(ids('zara', 'Member')).toEqual([]);
    expect(ids('', '', 'recent')).toEqual(['2', '3', '1']);
    expect(ids('', '', 'oldest')).toEqual(['1', '3', '2']);
  });
  test('the server\'s field rules', () => {
    expect(isUsername('asha.gtm')).toBe(true);
    expect(isUsername('ab')).toBe(false);
    expect(isUsername('.asha')).toBe(false);
    expect(isUsername('asha gtm')).toBe(false);
    expect(isIndianMobile('9800000011')).toBe(true);
    expect(isIndianMobile('+91 9800000011')).toBe(true);
    expect(isIndianMobile('1234567890')).toBe(false);
    expect(isEmail('a@b.co')).toBe(true);
    expect(isEmail('a@b')).toBe(false);
  });
  test('writes go to the panel\'s own endpoints', async () => {
    const calls: [string, string, unknown][] = [];
    const rec = (method: string) => async (path: string, body?: unknown) => { calls.push([method, path, body]); return {}; };
    const http = { post: rec('POST'), del: rec('DELETE'), patch: rec('PATCH') } as unknown as Http;
    const api = createPeopleApi({ http, isWeb: false });
    await api.removeMember('m 1');
    await api.withdrawInvite('i1');
    await api.resetPassword('m1', 'new-secret-1');
    await api.editPastNote('p1', 'n1', 'hello', 4);
    expect(calls).toEqual([
      ['POST', '/staff/members/m%201/deactivate', {}],
      ['DELETE', '/staff/invites/i1', undefined],
      ['POST', '/staff/members/m1/password', { password: 'new-secret-1' }],
      ['PATCH', '/staff/past-members/p1/notes/n1', { body: 'hello', rev: 4 }],
    ]);
  });
});

describe('past members', () => {
  test('time on the team', () => {
    expect(timeOnTeam(null)).toBe('Not known');
    expect(timeOnTeam(1)).toBe('1 day');
    expect(timeOnTeam(12)).toBe('12 days');
    expect(timeOnTeam(95)).toBe('3 months');
    expect(timeOnTeam(430)).toBe('1 year 2 months');
  });
  test('dates carry the year, in India time', () => {
    expect(dayWithYear('2025-10-14')).toBe('14 Oct 2025');
    expect(dayWithYear('2025-12-31T20:00:00Z')).toBe('1 Jan 2026');
    expect(dayWithYear('nonsense')).toBe('nonsense');
  });
});
