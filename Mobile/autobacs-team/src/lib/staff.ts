/**
 * HR "All staff" helpers (pure — tests/staff.test.ts). The server decides who
 * may see whom (GET /hr/employees is HR/admin only; per-person routes go
 * through requireEmployeeAccess). These only shape the screens.
 */
import type { AppCapabilities, AttendanceDay, StaffPayslipRow } from '../api/types';
import { formatMinutes } from './dates';

/**
 * Show rupee figures (salary breakup, payslip gross/net) on HR's phone.
 * Owner decision 2026-12-11: yes, same as the web HR panel. PAN and bank stay
 * masked to the last 4.
 */
export const SALARY_FIGURES_ON_PHONE = true;

/** The HR area (staff list + person pages) is for HR and admin logins only. */
export const canSeeStaff = (c: AppCapabilities | undefined): boolean => !!c?.isHr;

/** Team filter, same keys as config/staff.js STAFF_TEAMS ('sales' reads as GTM). */
export const TEAM_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'All teams' },
  { value: 'sales', label: 'GTM' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'operations', label: 'Operations' },
  { value: 'developer', label: 'Developer' },
  { value: 'hr', label: 'HR' },
];

/** Who is listed, as on the website. "Current" = joining, working or on notice. */
export type StaffStatus = 'current' | 'onboarding' | 'exited' | 'all';
export const STAFF_STATUSES: { value: StaffStatus; label: string }[] = [
  { value: 'current', label: 'Current' },
  { value: 'onboarding', label: 'Joining' },
  { value: 'exited', label: 'Left' },
  { value: 'all', label: 'All' },
];

export function teamLabel(team: string | undefined | null): string {
  if (!team) return '';
  return TEAM_OPTIONS.find((t) => t.value === team)?.label ?? team;
}

export type PersonTab = 'attendance' | 'leave' | 'salary' | 'profile';
export const PERSON_TABS: { value: PersonTab; label: string }[] = [
  { value: 'attendance', label: 'Attendance' },
  { value: 'leave', label: 'Leave' },
  { value: 'salary', label: 'Salary' },
  { value: 'profile', label: 'Profile' },
];

/**
 * A masked number: the server only ever stores/sends the last 4 (PAN, bank
 * account), so this never sees the full value. Anything longer than 4 is cut
 * to its last 4 anyway, so a future server change cannot leak it here.
 */
export function masked(last4: string | undefined | null): string {
  const v = String(last4 ?? '').trim();
  if (!v) return 'Not added';
  return `•••• ${v.slice(-4)}`;
}

/** The search box: trimmed, at most 60 characters (the server cuts there too). */
export function searchTerm(raw: string): string {
  return raw.trim().slice(0, 60);
}

/** One line under a day: "9:58 am → 6:40 pm · 8 h 12 min · Late 13m · Early 5m". */
export function dayDetail(d: AttendanceDay, time: (iso: string | null) => string): string {
  const parts: string[] = [];
  if (d.firstIn || d.lastOut) parts.push(`${time(d.firstIn)} → ${time(d.lastOut)}`);
  if (d.workedMinutes) parts.push(formatMinutes(d.workedMinutes));
  if (d.isLate && d.lateMinutes) parts.push(`Late ${d.lateMinutes}m`);
  if (d.isEarly && d.earlyMinutes) parts.push(`Early ${d.earlyMinutes}m${d.earlyAllowed ? ' (approved)' : ''}`);
  if (d.autoClosed) parts.push('Auto clock-out');
  return parts.join(' · ');
}

/** "Released" / "Draft — not sent to the person yet". HR sees drafts; staff never do. */
export function payslipStatus(p: Pick<StaffPayslipRow, 'released'>): { label: string; tone: 'ok' | 'warn' } {
  return p.released ? { label: 'Released', tone: 'ok' } : { label: 'Draft', tone: 'warn' };
}

const STATUS_LABEL: Record<string, string> = { onboarding: 'Joining', active: 'Active', notice: 'On notice', exited: 'Left' };
export const employeeStatusLabel = (s: string): string => STATUS_LABEL[s] ?? s;
