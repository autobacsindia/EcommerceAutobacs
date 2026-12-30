/**
 * Words and small rules of the admin's company pages (RV web admin/overview,
 * /team-activity, /staff). Pure, tested in tests/adminCompany.test.ts. Every
 * figure is the server's; the server checks every change again.
 */
import type { Overview, RoleBody, StaffMember } from '../api/adminCompany';
import { formatDay } from './dates';
import { STAFF_TEAMS } from './delays';
import { rupees } from './format';

/** The first day the server accepts (adminOverviewService FIRST_DAY). */
export const FIRST_DAY = '2024-01-01';
/** A typed or picked day the server would take; otherwise the page stays where it is. */
export const goodDay = (ymd: string, today: string) => /^\d{4}-\d{2}-\d{2}$/.test(ymd) && ymd >= FIRST_DAY && ymd <= today;

/** A wait in clock time, as RV web says it: "35 min", "7 h", "3 d 4 h". */
export function waitText(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d ${h % 24} h`;
}
export const hoursText = (h: number) => waitText(h * 3_600_000);
export const activityTeam = (t: string | null) => (t ? (t === 'admin' ? 'Admin' : STAFF_TEAMS[t] ?? t) : 'No team');

/** "₹12,400 and 1 foreign bill": counted, but not in the rupee total. */
export const amountLine = (m: { amount: number; pending?: number }) =>
  `${rupees(m.amount)}${m.pending ? ` and ${m.pending} foreign ${m.pending === 1 ? 'bill' : 'bills'}` : ''}`;
export function toPayLine(p: Overview['money']['toPay']): string {
  if (!p.onHold) return amountLine(p);
  return `${amountLine(p)} · ${p.onHold} on hold${p.onHoldAmount ? ` (${rupees(p.onHoldAmount)}, not counted)` : ''}`;
}
/** A past day counts from the 1st of its month up to that day. */
export const paidLabel = (day: Overview['day']) => (day.isToday ? 'Paid this month' : `Paid ${formatDay(day.monthFrom)} to ${formatDay(day.date)}`);

/** The order behind an activity line (the server sends RV web links). */
export const feedOrderId = (link: string | null) => /^\/admin\/orders\/([a-f0-9]{24})$/i.exec(link ?? '')?.[1] ?? null;

// ── staff and teams ──

export const GTM_ROLES = [{ value: 'lead', label: 'GTM lead' }, { value: 'executive', label: 'GTM executive' }, { value: 'support', label: 'Support' }];
export type RoleDraft = { team: string; isHead: boolean; subRole: string };
export const roleDraftOf = (m: StaffMember, team: string): RoleDraft => ({ team, isHead: m.isHead, subRole: m.subRole ?? 'lead' });
const gtmMember = (d: RoleDraft) => d.team === 'sales' && !d.isHead;
/** Only a GTM member has a role inside the team (a head and other teams do not). */
export const roleBody = (d: RoleDraft): RoleBody => ({ team: d.team, isHead: d.isHead, ...(gtmMember(d) ? { subRole: d.subRole } : {}) });
export const roleChanged = (d: RoleDraft, was: RoleDraft) => d.team !== was.team || d.isHead !== was.isHead || (gtmMember(d) && d.subRole !== was.subRole);
export function roleText(d: RoleDraft): string {
  const team = STAFF_TEAMS[d.team] ?? d.team;
  return d.isHead ? `${team} head` : gtmMember(d) ? GTM_ROLES.find((r) => r.value === d.subRole)?.label ?? 'GTM member' : `${team} member`;
}
export const roleQuestion = (name: string, d: RoleDraft, was: RoleDraft) =>
  `Change ${name} from ${roleText(was)} to ${roleText(d)}? They will be signed out everywhere and sign in again with the new access.`
  + (d.isHead && !was.isHead ? ' A team head can add and remove members.' : '');
export const removeQuestion = (name: string, team: string) =>
  `Remove ${name} from the ${team} team? They are signed out at once and can no longer sign in. Their past work (orders, chats, approvals) stays and still shows their name.`;
