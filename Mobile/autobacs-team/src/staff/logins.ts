/** What can be done to a login, in the website's words (pure — tests/logins.test.ts). The server decides who may. */
import type { LoginPlace, LoginRow } from '../api/types';

export type LoginAct = 'edit' | 'password' | 'pause' | 'resume' | 'sign-out' | 'deactivate' | 'restore' | 'make-admin' | 'remove-admin';

export const ACT_TEXT: Record<LoginAct, { label: string; about: string; save: string; done: string; danger?: boolean }> = {
  edit: { label: 'Edit', about: 'A new team, role or username signs them out. They sign in again with the new access.', save: 'Save changes', done: 'saved.' },
  password: { label: 'New password', about: 'The old password stops working at once and they are signed out everywhere.', save: 'Save password', done: 'has a new password.' },
  pause: { label: 'Pause', about: 'They are signed out and cannot sign in until you switch the login on again. Their team, work and records stay.', save: 'Pause login', done: 'is paused.' },
  resume: { label: 'Switch on again', about: 'They can sign in again with the same username and password.', save: 'Switch on', done: 'can sign in again.' },
  'sign-out': { label: 'Sign out everywhere', about: 'Every phone and browser is signed out. They can sign in again with the same password.', save: 'Sign out', done: 'is signed out everywhere.' },
  deactivate: { label: 'Remove access', about: 'They are signed out and can no longer sign in. Attendance, leave, payslips and past work all stay. You can give access back later.', save: 'Remove access', done: 'no longer has access. Their records are kept.', danger: true },
  restore: { label: 'Give access back', about: 'They come back to the same account, with their history.', save: 'Give access back', done: 'has access again.' },
  'make-admin': { label: 'Make Admin', about: 'An Admin can open and change everything: orders, money, salaries and every login. They leave their team, and need not clock in.', save: 'Make Admin', done: 'is now an Admin.', danger: true },
  'remove-admin': { label: 'Take away Admin', about: 'They go to the team you choose and are signed out. From tomorrow they clock in like everyone else.', save: 'Take away Admin', done: 'is no longer an Admin.', danger: true },
};

/** The buttons this login gets, in the order they are used. */
export function actionsFor(l: LoginRow, byAdmin: boolean): LoginAct[] {
  if (!l.canManage) return [];
  if (l.isSelf) return ['edit'];
  if (l.status === 'removed') return ['restore'];
  return [
    'edit',
    ...(l.companyAccount ? (['password'] as const) : []),
    l.status === 'paused' ? 'resume' : 'pause',
    'sign-out',
    ...(l.role === 'admin' ? (['remove-admin'] as const) : [...(byAdmin ? (['make-admin'] as const) : []), 'deactivate' as const]),
  ];
}

export type LoginForm = { name: string; phone: string; username: string; place: LoginPlace; password: string; reason: string };
export const loginForm = (l: LoginRow): LoginForm => ({
  name: l.name, phone: l.phone || '', username: l.username || '', password: '', reason: '',
  place: { team: l.team || '', isHead: l.role === 'staff' && l.isHead, subRole: l.subRole || 'lead' },
});

/** Which boxes an action shows. */
export const asksFor = (l: LoginRow, act: LoginAct) => ({
  who: act === 'edit',
  username: act === 'edit' && l.companyAccount && !l.isSelf,
  place: act === 'restore' || act === 'remove-admin' || (act === 'edit' && l.role === 'staff' && !l.isSelf),
  password: act === 'password' || (act === 'restore' && l.companyAccount),
  why: act !== 'edit' && act !== 'password',
  mustSayWhy: act === 'deactivate' || act === 'make-admin' || act === 'remove-admin',
});

/** The server's own rules (config/staff.js). */
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/;
export const cleanUsername = (v: string) => v.toLowerCase().replace(/\s+/g, '');
export const usernameProblem = (v: string) => (USERNAME.test(v) ? '' : 'Username: 3–30 lowercase letters, numbers, dot, dash or underscore.');
export const passwordProblem = (v: string) => (v.length < 8 ? 'The password needs at least 8 characters.' : '');

export function loginProblem(l: LoginRow, act: LoginAct, f: LoginForm): string {
  const asks = asksFor(l, act);
  if (asks.who && f.name.trim().length < 2) return 'Give their full name.';
  if (asks.who && !f.phone.trim()) return 'Give their mobile number.';
  if (asks.username && usernameProblem(f.username)) return usernameProblem(f.username);
  if (asks.place && !f.place.team) return 'Choose a team.';
  if (asks.password && passwordProblem(f.password)) return passwordProblem(f.password);
  if (asks.mustSayWhy && f.reason.trim().length < 3) return 'Say why. It is kept in the history.';
  return '';
}

export const GTM_ROLES = [
  { value: 'lead', label: 'GTM lead' }, { value: 'executive', label: 'GTM executive' }, { value: 'support', label: 'Customer support' },
];
/** The body the server takes: a GTM role only for a GTM member who is not the head. */
export const placeBody = (p: LoginPlace): LoginPlace => ({
  team: p.team, isHead: p.isHead, ...(p.team === 'sales' && !p.isHead ? { subRole: p.subRole || 'lead' } : {}),
});

export const LOGIN_STATUS: Record<LoginRow['status'], { label: string; tone: 'ok' | 'warn' | 'grey' }> = {
  active: { label: 'Can sign in', tone: 'ok' }, paused: { label: 'Paused', tone: 'warn' }, removed: { label: 'No access', tone: 'grey' },
};
/** "Operations · Member"; a label that already names the team ("GTM head") stands alone. */
export function roleText(l: LoginRow): string {
  if (l.role === 'admin') return 'Admin';
  const label = l.roleLabel || (l.isHead ? 'Head' : 'Member');
  return l.teamLabel && !label.startsWith(l.teamLabel) ? `${l.teamLabel} · ${label}` : label;
}

/** Every word must appear in the name, login, email, mobile or employee code. */
export function filterLogins(rows: LoginRow[], { q, team }: { q: string; team: string }): LoginRow[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((l) => {
    if (team && (l.role === 'admin' || l.team !== team)) return false;
    const hay = [l.name, l.username, l.email, l.phone, l.employee?.employeeCode, l.role === 'admin' ? 'admin' : ''].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// No look-alike characters: a password is read out or typed from a note.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
/** A random password from `bytes` (secure random numbers). Bytes that would favour some letters are skipped. */
export function passwordFrom(random: (n: number) => Uint8Array, length = 12): string {
  const fair = 256 - (256 % LETTERS.length);
  let out = '';
  while (out.length < length) {
    for (const b of random(length * 2)) if (b < fair && out.length < length) out += LETTERS[b % LETTERS.length];
  }
  return `${out}#7`;
}
