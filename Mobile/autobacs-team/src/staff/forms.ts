/**
 * What HR fills in for someone else (pure — tests/staffForms.test.ts). The phone only stops
 * obvious mistakes, with the website's words; the server counts the days, checks the
 * balance and decides.
 */
import type { EmployeeDevice, FaceStatus, LeaveStatus, OnDutyRequest, OnDutySession, PunchType, StaffLogin } from '../api/types';
import type { StaffLeaveInput } from '../api/staffAdmin';
import { isRealDate } from '../lib/dates';
import { teamLabel } from '../lib/staff';

/**
 * One id per filled-in form: a double tap or a retry after a lost answer is the same
 * request, so the server keeps one. A changed form is a new request.
 */
export function requestIds(make: () => string) {
  let last: { form: string; id: string } | null = null;
  return (form: unknown): string => {
    const key = JSON.stringify(form);
    if (last?.form !== key) last = { form: key, id: make() };
    return last.id;
  };
}

export const PUNCH_OPTIONS: { value: PunchType; label: string }[] = [
  { value: 'in', label: 'Clock in' },
  { value: 'out', label: 'Clock out' },
  { value: 'break_start', label: 'Break start' },
  { value: 'break_end', label: 'Break end' },
];

export function punchProblem(f: { date: string; time: string; note: string }, today: string): string {
  if (!isRealDate(f.date) || !/^\d{2}:\d{2}$/.test(f.time)) return 'Pick a day and a time.';
  if (f.date > today) return 'That day is in the future.';
  if (f.note.trim().length < 3) return 'Say why HR is adding this (for example "worked at the customer site").';
  return '';
}

export type HalfDay = 'full' | 'first' | 'second';
export type StaffLeaveForm = { leaveType: string; from: string; to: string; half: HalfDay; reason: string };
export const HALF_OPTIONS: { value: HalfDay; label: string }[] = [
  { value: 'full', label: 'Full day' }, { value: 'first', label: 'First half' }, { value: 'second', label: 'Second half' },
];

export function staffLeaveProblem(f: StaffLeaveForm): string {
  if (!f.leaveType) return 'Pick a leave type.';
  if (!isRealDate(f.from) || !isRealDate(f.to) || f.to < f.from) return 'The last day must be on or after the first day.';
  if (f.reason.trim().length < 3) return 'Say why (for example "phoned in sick").';
  return '';
}
/** A half day exists only for a single day, and only for a type that allows it. */
export function staffLeaveBody(f: StaffLeaveForm, allowHalfDay: boolean): Omit<StaffLeaveInput, 'clientRequestId'> {
  const half = f.from === f.to && allowHalfDay ? f.half : 'full';
  return { leaveType: f.leaveType, from: f.from, to: f.to, firstHalfOnly: half === 'first', secondHalfOnly: half === 'second', reason: f.reason.trim() };
}

/** "4", "1.5" or "-2" days as half-days. null = not a whole or half number of days, or nothing. */
export function daysToHalfDays(text: string): number | null {
  const n = Number(text.trim().replace(/^[−–]/, '-'));
  if (!text.trim() || !Number.isFinite(n) || n === 0) return null;
  return Number.isInteger(n * 2) ? n * 2 : null;
}
export function adjustProblem(f: { leaveType: string; days: string; reason: string }): string {
  if (!f.leaveType) return 'Pick a leave type.';
  if (daysToHalfDays(f.days) === null) return 'Enter days to add (like 4 or 1.5) or take away (like -2).';
  if (f.reason.trim().length < 3) return 'Say why the balance is being changed.';
  return '';
}

export type HomeForm = { from: string; to: string; session: OnDutySession; reason: string };
export function homeProblem(f: HomeForm): string {
  if (!isRealDate(f.from) || !isRealDate(f.to) || f.to < f.from) return 'The last day must be on or after the first day.';
  if (f.reason.trim().length < 3) return 'Say what they will work on.';
  return '';
}
export const homeBody = (f: HomeForm) => ({
  kind: 'work_from_home' as const, from: f.from, to: f.to, session: f.from === f.to ? f.session : ('full' as const), reason: f.reason.trim(),
});
/** What the server decided: HR adding a home day usually approves it, but not always. */
export const homeSavedText = (r: Pick<OnDutyRequest, 'status'>) =>
  r.status === 'approved' ? 'Added. They can clock in from home on those days.' : 'Saved. Another HR person or an admin must approve it.';

/** Waiting or approved: HR may still cancel it. */
export const canCancel = (status: LeaveStatus) => status === 'pending_head' || status === 'pending_hr' || status === 'approved';

// ── the app login, phones and face ───────────────────────────────────────────

/** How a login is shown: "@neha · GTM". */
export const loginLine = (l: StaffLogin) => [l.username ? `@${l.username}` : l.email, l.role === 'admin' ? 'Admin' : teamLabel(l.team)].filter(Boolean).join(' · ');

/** Whether a login in the search can be picked for this person, and what to say beside it. */
export function loginChoice(l: StaffLogin, person: { id?: string; user?: string | null }, anyLogin = false): { free: boolean; note: string } {
  if (anyLogin) return { free: true, note: '' };
  if (person.user && l.id === person.user) return { free: false, note: 'Linked here' };
  if (l.linkedTo && l.linkedTo.id !== person.id) return { free: false, note: `Used by ${l.linkedTo.name} (${l.linkedTo.employeeCode})` };
  return { free: true, note: '' };
}

/** Only the phones that matter now: the one in use and any waiting for HR. */
export const phonesNow = (list: EmployeeDevice[]) => list.filter((d) => d.active || d.pendingApproval);
export const phoneName = (d: Pick<EmployeeDevice, 'model' | 'platform'>) => d.model || (d.platform === 'ios' ? 'iPhone' : 'Android phone');

const FACE_TEXT: Record<string, string> = {
  none: 'Not set up yet',
  enrolled: 'Set up',
  reenrol_allowed: 'Allowed to set up again (waiting for the person)',
  withdrawn: 'Consent withdrawn',
  deleted: 'Face data deleted',
};
export const faceText = (f: Pick<FaceStatus, 'status'>) => FACE_TEXT[f.status] ?? f.status;
