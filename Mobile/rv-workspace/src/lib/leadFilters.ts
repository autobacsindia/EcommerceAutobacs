/**
 * The lead lists' filters: the same choices as RV web (components/staff/leads/
 * {MetaLeadsList,TeamLeadsList}.tsx), so both show the same leads for the same
 * picks. Tested in tests/leadFilters.test.ts.
 */
import { addDays, istDate } from './dates';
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
};
export const NO_FILTERS: LeadFilters = { person: '', followUp: '', due: '', tab: '', status: '', cameIn: '' };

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
  { value: 'newest', label: 'Newest first' },
  { value: 'score', label: 'Hottest first' },
  { value: 'updated', label: 'Recently active' },
];
export const CAME_IN_FILTERS = [
  { value: 'today', label: 'Came in today' },
  { value: 'yesterday', label: 'Came in yesterday' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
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

/** Is any filter that this list uses on? Resolved lists have no status or deadline. */
export function anyFilter(kind: 'website' | 'meta', f: LeadFilters, resolved: boolean): boolean {
  if (f.person || f.followUp) return true;
  return kind === 'meta' ? !!(f.tab || (!resolved && f.due)) : !!(f.cameIn || (!resolved && f.status));
}
