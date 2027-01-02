import type { LoginRow } from '../src/api/types';
import { actionsFor, asksFor, filterLogins, loginForm, loginProblem, passwordFrom, placeBody, roleText, usernameProblem } from '../src/staff/logins';

const row = (x: Partial<LoginRow> = {}): LoginRow => ({
  id: 'u1', name: 'Test Sam', email: '', username: 'test.sam', companyAccount: true, phone: '9876543210', isHead: false, subRole: 'lead', roleLabel: 'GTM lead',
  team: 'sales', teamLabel: 'GTM', role: 'staff', status: 'active', lastLoginAt: null, removedAt: null, employee: null, canManage: true, isSelf: false, ...x,
});

describe('which buttons a login gets', () => {
  test('HR: everything for staff except Make Admin', () => {
    expect(actionsFor(row(), false)).toEqual(['edit', 'password', 'pause', 'sign-out', 'deactivate']);
    expect(actionsFor(row(), true)).toContain('make-admin');
  });
  test('a login the server says they may not manage gets none', () => {
    expect(actionsFor(row({ role: 'admin', canManage: false }), false)).toEqual([]);
  });
  test('own login: name and mobile only, never the username or team', () => {
    const me = row({ isSelf: true });
    expect(actionsFor(me, true)).toEqual(['edit']);
    expect(asksFor(me, 'edit')).toMatchObject({ who: true, username: false, place: false });
  });
  test('paused, removed, and an Admin', () => {
    expect(actionsFor(row({ status: 'paused' }), false)).toContain('resume');
    expect(actionsFor(row({ status: 'removed', role: 'removed' }), true)).toEqual(['restore']);
    const admin = actionsFor(row({ role: 'admin' }), true);
    expect(admin).toContain('remove-admin');
    expect(admin).not.toContain('deactivate');
  });
  test('a login with its own email has no password to set here', () => {
    const l = row({ companyAccount: false });
    expect(actionsFor(l, true)).not.toContain('password');
    expect(asksFor(l, 'restore').password).toBe(false);
  });
});

test('what is still missing, in words', () => {
  const l = row();
  const f = loginForm(l);
  expect(loginProblem(l, 'edit', f)).toBe('');
  expect(loginProblem(l, 'edit', { ...f, username: 'A B' })).toMatch(/Username/);
  expect(loginProblem(l, 'password', { ...f, password: 'short' })).toMatch(/8 characters/);
  expect(loginProblem(l, 'deactivate', f)).toMatch(/Say why/);
  expect(loginProblem(l, 'pause', f)).toBe('');
  expect(loginProblem(row({ status: 'removed' }), 'restore', { ...f, place: { team: '', isHead: false } })).toBe('Choose a team.');
  expect(usernameProblem('sam.sales')).toBe('');
});

test('a GTM role goes only with a GTM member', () => {
  expect(placeBody({ team: 'sales', isHead: false })).toEqual({ team: 'sales', isHead: false, subRole: 'lead' });
  expect(placeBody({ team: 'sales', isHead: true, subRole: 'lead' })).toEqual({ team: 'sales', isHead: true });
  expect(placeBody({ team: 'hr', isHead: false, subRole: 'lead' })).toEqual({ team: 'hr', isHead: false });
});

test('search and the role in words', () => {
  const rows = [row(), row({ id: 'u2', name: 'Test Admin', username: 'test.admin', role: 'admin', team: null })];
  expect(filterLogins(rows, { q: 'admin', team: '' }).map((l) => l.id)).toEqual(['u2']);
  expect(filterLogins(rows, { q: 'test sam', team: 'sales' }).map((l) => l.id)).toEqual(['u1']);
  expect(roleText(rows[0])).toBe('GTM lead');
  expect(roleText(rows[1])).toBe('Admin');
  expect(roleText(row({ teamLabel: 'Operations', roleLabel: 'Member' }))).toBe('Operations · Member');
});

test('a made password: long enough, no look-alikes, and never built from a biased byte', () => {
  let n = 0;
  const p = passwordFrom((k) => Uint8Array.from({ length: k }, () => (n++ * 37) % 256));
  expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{12}#7$/);
  const only255 = [new Uint8Array(24).fill(255), new Uint8Array(24).fill(1)];
  expect(passwordFrom(() => only255.shift()!)).toBe(`${'B'.repeat(12)}#7`);
});
