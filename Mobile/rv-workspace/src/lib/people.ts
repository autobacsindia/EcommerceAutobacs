/**
 * Small pure rules of the profile, password and team screens — the same ones
 * RV web applies before it sends (StaffProfileForm, team/password,
 * TeamMembersPanel, pastMembers/types). The server checks everything again.
 * Tested in tests/people.test.ts.
 */
import type { Member, MyProfile, ProfileBody } from '../api/people';

export type ProfileForm = { name: string; phone: string; jobTitle: string; dateOfBirth: string; ecName: string; ecPhone: string; bio: string };

export const toProfileForm = (p: MyProfile): ProfileForm => ({
  name: p.name || '',
  phone: p.phone || '',
  jobTitle: p.profile.jobTitle,
  dateOfBirth: p.profile.dateOfBirth,
  ecName: p.profile.emergencyContact.name,
  ecPhone: p.profile.emergencyContact.phone,
  bio: p.profile.bio,
});

/** What PUT /profile takes. Email, team and role are never sent. */
export const profileBody = (f: ProfileForm): ProfileBody => ({
  name: f.name,
  phone: f.phone,
  profile: {
    jobTitle: f.jobTitle,
    dateOfBirth: f.dateOfBirth,
    emergencyContact: f.ecName || f.ecPhone ? { name: f.ecName, phone: f.ecPhone } : null,
    bio: f.bio,
  },
});

/**
 * "Change password" (POST /staff/password) is for staff who sign in with their own email. A company
 * login's password is its head's / the admin's to change, and the admin's profile on RV web has no
 * such link — the server refuses both.
 */
export const canChangeOwnPassword = (me: { role: string; username?: string | null }) => me.role === 'staff' && !me.username;

/** The web form's own checks (required, 8–72, the two must match). '' = fine. */
export function passwordProblem(current: string, next: string, confirm: string): string {
  if (!current) return 'Enter your current password.';
  if (next.length < 8 || next.length > 72) return 'The new password must be 8 to 72 characters.';
  if (next !== confirm) return 'The two new passwords do not match.';
  return '';
}

/** A company login name (config/staff.js): 3–30 of a–z, 0–9, dot, dash, underscore. */
export const isUsername = (s: string) => /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/.test(s.trim().toLowerCase());
/** The server's rule for a staff mobile. */
export const isIndianMobile = (s: string) => /^(\+91[\s-]?)?[6-9]\d{9}$/.test(s.trim());
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

/** Every typed word must appear in the name, login, email or mobile; sorted by name. */
export type MemberSort = 'name' | 'recent' | 'oldest';
export const MEMBER_SORTS: { value: MemberSort; label: string }[] = [
  { value: 'name', label: 'Name A–Z' }, { value: 'recent', label: 'Recently added' }, { value: 'oldest', label: 'Added longest ago' },
];
const roleOf = (m: Member) => m.roleLabel || 'Member';
const added = (m: Member) => Date.parse(m.addedAt) || 0;
/** The roles people on this team have, for the filter. */
export const memberRoles = (members: Member[]): string[] => [...new Set(members.map(roleOf))].sort();

export function filterMembers(members: Member[], q: string, role = '', sort: MemberSort = 'name'): Member[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return members
    .filter((m) => {
      if (role && roleOf(m) !== role) return false;
      const hay = [m.name, m.username, m.email, m.phone].filter(Boolean).join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => (sort === 'recent' ? added(b) - added(a) : sort === 'oldest' ? added(a) - added(b) : 0) || a.name.localeCompare(b.name));
}

/**
 * "Remove" on a member (TeamMembersPanel canRemove): only when the server says
 * this person manages the team, never on yourself, and a head never on another head.
 */
export const canRemoveMember = (canManage: boolean, m: Pick<Member, 'id' | 'isHead'>, myId: string, isAdmin: boolean) =>
  canManage && m.id !== myId && (isAdmin || !m.isHead);

/** "1 year 2 months", "3 months", "12 days". */
export function timeOnTeam(days: number | null): string {
  if (days === null) return 'Not known';
  if (days < 31) return `${days} day${days === 1 ? '' : 's'}`;
  const months = Math.floor(days / 30.44);
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const part = (n: number, w: string) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return [part(years, 'year'), part(rest, 'month')].filter(Boolean).join(' ');
}

const TRAINING_STATUS: Record<string, string> = {
  learning: 'Still learning', marking: 'Test being marked', ready_for_signoff: 'Waiting for sign-off', needs_help: 'Needed help', signed_off: 'Signed off',
};
export const pastTrainingLabel = (s: string) => TRAINING_STATUS[s] ?? s;

const ORDER_STATUS: Record<string, string> = {
  awaiting_payment: 'Waiting for payment', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', returned: 'Returned', cancelled: 'Cancelled',
};
export const pastOrderStatusLabel = (s: string) => ORDER_STATUS[s] ?? s;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2025-10-14' (or an ISO time) → '14 Oct 2025', in India time. */
export function dayWithYear(value: string): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const ist = new Date(d.getTime() + 5.5 * 3600_000);
  return `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}`;
}
