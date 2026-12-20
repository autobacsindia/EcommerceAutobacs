/**
 * Comp-off on the Leave tab: what to say about each worked day off. All
 * figures are the server's (half-days); this only words them. The server
 * decides whether a comp-off request is allowed (worked before the leave,
 * leave on or before the use-by date, not already reserved).
 */
import type { CompOffCredit, CompOffSummary, LeaveType } from '../api/types';
import { addDays, formatDay } from './dates';
import { halfDaysToDays } from './format';

/** A use-by date this close (days) shows as a warning. */
export const SOON_DAYS = 7;

export const isCompOffType = (t: Pick<LeaveType, 'accrual' | 'code'> | null | undefined): boolean =>
  !!t && (t.accrual === 'comp_off' || (t.accrual === undefined && t.code === 'COMP'));

export type CreditLine = { key: string; title: string; sub: string; chip: string; tone: 'ok' | 'warn' | 'grey' };

const days = (halfDays: number) => `${halfDaysToDays(halfDays)} ${halfDays === 2 ? 'day' : 'days'}`;

export function creditLine(c: CompOffCredit, today: string): CreditLine {
  const title = `Worked ${formatDay(c.workDate)}`;
  if (c.expired || c.left <= 0) {
    const chip = c.lapsed > 0 ? `${halfDaysToDays(c.lapsed)} expired` : c.earned <= 0 ? 'Taken back' : 'Used';
    return { key: c.workDate, title, sub: `${days(c.earned)} earned`, chip, tone: 'grey' };
  }
  const soon = c.expiresOn <= addDays(today, SOON_DAYS);
  return {
    key: c.workDate,
    title,
    sub: `Use by ${formatDay(c.expiresOn)}${c.used > 0 ? ` · ${halfDaysToDays(c.used)} used` : ''}`,
    chip: `${halfDaysToDays(c.left)} left`,
    tone: soon ? 'warn' : 'ok',
  };
}

/** The card's headline, or null when there is nothing to show (none earned, nothing pending). */
export function compOffHeadline(s: CompOffSummary | undefined): string | null {
  if (!s?.enabled) return null;
  if (!s.credits.length && s.balance === 0 && s.pending === 0) return null;
  const pending = s.pending > 0 ? ` (${halfDaysToDays(s.pending)} waiting for approval)` : '';
  return `${halfDaysToDays(Math.max(0, s.available))} comp-off ${s.available === 2 ? 'day' : 'days'} to use${pending}`;
}

/** The soonest use-by date of a credit that still has something left, for the apply form. */
export function nextExpiry(s: CompOffSummary | undefined): string | null {
  const live = (s?.credits ?? []).filter((c) => !c.expired && c.left > 0).map((c) => c.expiresOn).sort();
  return live[0] ?? null;
}

export const COMP_OFF_RULE = (expiryDays: number) =>
  `You earn comp-off by working a weekly off or holiday (a full day = 1, a short day = ½). Take it after the day you worked, within ${expiryDays} days.`;
