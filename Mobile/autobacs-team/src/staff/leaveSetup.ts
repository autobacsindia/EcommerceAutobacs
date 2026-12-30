/**
 * The leave type form and the words around giving out leave and closing a year (pure,
 * tests/leaveSetup.test.ts). Same limits and wording as the website. People type DAYS; the
 * server keeps half-days.
 */
import type { CompOffChange, CompOffRun, LeaveAccrual, LeaveTypeInput, LeaveTypeSetup, YearEndPreview, YearEndResult } from '../api/leaveSetup';
import { isRealDate } from '../lib/dates';
import { halfDaysToDays } from '../lib/format';

const MAX_QUOTA_DAYS = 365;
const MAX_NOTICE_DAYS = 90;
const MAX_DOCUMENT_DAYS = 60;

export const ACCRUAL_LABEL: Record<LeaveAccrual, string> = {
  yearly_upfront: 'All at the start of the year', monthly: 'A little each month', comp_off: 'Earned by working a day off',
};
/** Comp-off is one fixed type: a type cannot switch to it or from it. */
export const ACCRUAL_OPTIONS = (['yearly_upfront', 'monthly'] as const).map((value) => ({ value: value as LeaveAccrual, label: ACCRUAL_LABEL[value] }));

/** What "Add standard leave types" creates (DEFAULT_LEAVE_TYPES on the server). */
export const STANDARD_TYPES: { name: string; note: string }[] = [
  { name: 'Casual leave (CL)', note: '8 days a year, paid. Given at the start of the year. Apply 1 day ahead.' },
  { name: 'Sick leave (SL)', note: '6 days a year, paid. Given at the start of the year. Doctor’s note after 2 days.' },
  { name: 'Earned leave (EL)', note: '12 days a year, paid. 1 day added each month. Up to 30 days carry over. Apply 7 days ahead.' },
  { name: 'Leave without pay (LOP)', note: 'No limit, unpaid. Used when someone has no paid leave left.' },
  { name: 'Comp-off (COMP)', note: 'Paid. 1 day for each weekly off or holiday worked (½ for a short day).' },
];

export type LeaveTypeForm = {
  code: string; name: string; days: string; paid: boolean; accrual: LeaveAccrual; carryDays: string; noticeDays: string; documentDays: string;
  allowHalfDay: boolean; sandwich: boolean; encashable: boolean; allowNegative: boolean;
};
export const leaveTypeForm = (t?: LeaveTypeSetup): LeaveTypeForm => ({
  code: t?.code ?? '', name: t?.name ?? '', days: halfDaysToDays(t?.annualQuotaHalfDays ?? 0), paid: t?.paid ?? true, accrual: t?.accrual ?? 'yearly_upfront',
  carryDays: halfDaysToDays(t?.carryForwardMaxHalfDays ?? 0), noticeDays: String(t?.minNoticeDays ?? 0), documentDays: String(t?.documentAfterDays ?? 0),
  allowHalfDay: t?.allowHalfDay ?? true, sandwich: t?.sandwich ?? false, encashable: t?.encashable ?? false, allowNegative: t?.allowNegative ?? false,
});

/** "7.5" days as 15 half-days; null = not 0 to 365 in steps of 0.5. */
function halves(text: string): number | null {
  const s = text.trim();
  const n = Number(s) * 2;
  return /^\d+(\.\d+)?$/.test(s) && Number.isInteger(n) && n <= MAX_QUOTA_DAYS * 2 ? n : null;
}
function whole(text: string, max: number): number | null {
  const s = text.trim();
  return /^\d+$/.test(s) && Number(s) <= max ? Number(s) : null;
}

export function leaveTypeInput(f: LeaveTypeForm, isNew: boolean): { problem: string } | { input: LeaveTypeInput } {
  const code = f.code.trim().toUpperCase();
  if (isNew && !/^[A-Z0-9]{1,10}$/.test(code)) return { problem: 'Code is 1–10 letters or numbers, e.g. CL.' };
  const name = f.name.trim();
  if (!name) return { problem: 'Give the leave type a name.' };
  const minNoticeDays = whole(f.noticeDays, MAX_NOTICE_DAYS);
  if (minNoticeDays === null) return { problem: `Days of notice must be a whole number from 0 to ${MAX_NOTICE_DAYS}.` };
  const documentAfterDays = whole(f.documentDays, MAX_DOCUMENT_DAYS);
  if (documentAfterDays === null) return { problem: `"Ask for a document after" must be a whole number from 0 to ${MAX_DOCUMENT_DAYS}.` };
  const input: LeaveTypeInput = { name, paid: f.paid, minNoticeDays, documentAfterDays, allowHalfDay: f.allowHalfDay, sandwich: f.sandwich };
  if (isNew) input.code = code;
  // Comp-off is earned day by day: no yearly number, nothing carried, never below zero.
  if (f.accrual === 'comp_off') return { input };
  const quota = halves(f.days);
  if (quota === null) return { problem: `Days per year must be 0 to ${MAX_QUOTA_DAYS}, in steps of 0.5.` };
  const carry = halves(f.carryDays);
  if (carry === null) return { problem: `Carry over must be 0 to ${MAX_QUOTA_DAYS} days, in steps of 0.5.` };
  return { input: { ...input, accrual: f.accrual, annualQuotaHalfDays: quota, carryForwardMaxHalfDays: carry, encashable: f.encashable, allowNegative: f.allowNegative } };
}

const days = (halfDays: number) => `${halfDaysToDays(halfDays)} ${halfDays === 2 ? 'day' : 'days'}`;

/** "12 days a year · A little each month". */
export function leaveTypeLine(t: LeaveTypeSetup): string {
  const quota = t.accrual === 'comp_off' ? '' : t.annualQuotaHalfDays ? `${days(t.annualQuotaHalfDays)} a year` : t.allowNegative ? 'No limit' : '0 days';
  return [quota, quota === 'No limit' ? '' : ACCRUAL_LABEL[t.accrual] ?? ''].filter(Boolean).join(' · ');
}

export const grantedText = (what: string, inserted: number) =>
  inserted ? `Done. ${what} added (${inserted} ${inserted === 1 ? 'entry' : 'entries'}).` : `Nothing new. ${what} was already given.`;

export function yearEndText(p: YearEndPreview): string {
  const main = p.rows.length
    ? `${p.totals.employees} ${p.totals.employees === 1 ? 'person' : 'people'}: ${days(p.totals.carriedHalfDays)} carried into ${p.nextYear}, ${days(p.totals.lapsedHalfDays)} lapse.`
    : `Nothing left to close for ${p.year}.`;
  return p.totals.alreadyClosed ? `${main} ${p.totals.alreadyClosed} ${p.totals.alreadyClosed === 1 ? 'balance was' : 'balances were'} already closed and stay as they are.` : main;
}
export const yearClosedText = (r: YearEndResult) => (r.rowsClosed
  ? `Done. ${r.year} is closed: ${days(r.carriedHalfDays)} carried into ${r.year + 1}, ${days(r.lapsedHalfDays)} lapsed.`
  : `Nothing new. ${r.year} was already closed.`);

// ── comp-off by hand ─────────────────────────────────────────────────────────

export type CompOffForm = { workDate: string; add: boolean; half: boolean; reason: string };
export function compOffProblem(f: CompOffForm): string {
  if (!isRealDate(f.workDate)) return 'Pick the day that was worked.';
  return f.reason.trim().length < 3 ? 'Say why (at least 3 letters).' : '';
}
export const compOffBody = (f: CompOffForm): Omit<CompOffChange, 'clientRequestId'> => {
  const n = f.half ? 1 : 2;
  return { workDate: f.workDate, halfDays: (f.add ? n : -n) as CompOffChange['halfDays'], reason: f.reason.trim() };
};
export const compOffRunText = (r: CompOffRun) => (r.skipped
  ? 'Comp-off is not switched on yet.'
  : `Done. ${days(r.granted ?? 0)} added, ${days(r.reversed ?? 0)} taken back, ${days(r.lapsed ?? 0)} expired.`);
