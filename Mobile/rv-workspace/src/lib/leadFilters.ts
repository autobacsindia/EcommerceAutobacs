/**
 * The lead lists' filters: the same choices as RV web (components/staff/leads/
 * {MetaLeadsList,TeamLeadsList}.tsx), so both show the same leads for the same
 * picks. Tested in tests/leadFilters.test.ts.
 */
import { addDays, isRealDate, istDate } from './dates';
import type { LeadSort } from '../api/leads';
import { FOLLOW_UP_OPTIONS } from './leads';

export type LeadFilters = {
  /** Meta: a user id. Website: a sales rep id. Both from GET …/people. */
  person: string;
  followUp: string;
  /** Meta only. */
  due: '' | 'overdue' | 'today';
  /** Meta only: a sheet tab's name. */
  tab: string;
  /** Website only. */
  status: string;
  cameIn: string;
  /** The days picked for cameIn 'days' (India days, both included). */
  from: string;
  to: string;
};
export const NO_FILTERS: LeadFilters = { person: '', followUp: '', due: '', tab: '', status: '', cameIn: '', from: '', to: '' };

export const FOLLOW_UP_FILTERS = [...FOLLOW_UP_OPTIONS.map((o) => ({ value: o.value as string, label: o.label })), { value: 'none', label: 'No follow-up yet' }];
export const DUE_FILTERS = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today (and overdue)' },
];
/** '' = open leads, the list's normal state. */
export const STATUS_FILTERS = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Resolved' },
  { value: 'all', label: 'Every status' },
];
export const SORT_OPTIONS = [
  { value: 'score', label: 'Hottest first' },
  { value: 'newest', label: 'Newest first' },
  { value: 'updated', label: 'Recently active' },
];
/** What the lists open on and Clear goes back to. Newest, not RV web's score order: sales missed new leads otherwise. */
export const FIRST_SORT: LeadSort = 'newest';
export const PICK_DAYS = 'days';
export const CAME_IN_FILTERS = [
  { value: 'today', label: 'Came in today' },
  { value: 'yesterday', label: 'Came in yesterday' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
  { value: PICK_DAYS, label: 'Choose days' },
];

/** India days, both ends included: what the server's ?from=&to= takes. */
export function cameInRange(choice: string, today = istDate()): { from?: string; to?: string } {
  switch (choice) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week': return { from: addDays(today, -6), to: today };
    case 'month': return { from: addDays(today, -29), to: today };
    case 'quarter': return { from: addDays(today, -89), to: today };
    default: return {};
  }
}

/** The website list's days: a quick choice, or the days picked. A day half typed is not sent. */
export function leadDays(f: LeadFilters, today = istDate()): { from?: string; to?: string } {
  if (f.cameIn !== PICK_DAYS) return cameInRange(f.cameIn, today);
  return { ...(isRealDate(f.from) ? { from: f.from } : {}), ...(isRealDate(f.to) ? { to: f.to } : {}) };
}

/** As on RV web: the first day picked shows that one day until a second is picked. */
export const pickFrom = (f: LeadFilters, from: string): Partial<LeadFilters> => ({ from, to: from && !f.from && !f.to ? from : f.to && from > f.to ? from : f.to });

/** Is any filter that this list uses on? Resolved lists have no status or deadline. */
export function anyFilter(kind: 'website' | 'meta', f: LeadFilters, resolved: boolean): boolean {
  if (f.person || f.followUp) return true;
  return kind === 'meta' ? !!(f.tab || (!resolved && f.due)) : !!(f.cameIn || (!resolved && f.status));
}
