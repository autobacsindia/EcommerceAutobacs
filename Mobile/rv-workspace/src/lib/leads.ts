/**
 * Lead follow-up rules the form needs before it can send — the same as the RV
 * web panel (Front-end/web/src/components/staff/leads/{followUpStatus,
 * FollowUpRecorder,metaLeadTypes,nextFollowUp}.ts). The server re-checks every
 * one of them; these only stop an obviously incomplete form. Tested in
 * tests/leads.test.ts.
 */
import type { FollowUpStatus, MetaLead } from '../api/types';
import type { NoBuyReason } from './couponFollowUp';
import { formatWhen, istDate } from './dates';

export const FOLLOW_UP_OPTIONS: readonly { value: FollowUpStatus; label: string; hint: string }[] = [
  { value: 'responded', label: 'Responded', hint: 'Spoke to the customer' },
  { value: 'whatsapp', label: 'WhatsApp', hint: 'Talked on WhatsApp' },
  { value: 'converted', label: 'Converted', hint: 'Agreed to buy — closes as Won once the order is paid' },
  { value: 'no_response', label: 'No response', hint: 'Did not pick up or reply. Counts toward today’s target only if you pressed Call here, or sent them a message from the app or panel, today' },
  { value: 'not_interested', label: 'Not interested', hint: 'Closes the lead. It moves to Resolved' },
  { value: 'other', label: 'Others', hint: 'Type what happened' },
];

/**
 * Lead lists open on All, as on RV web. New leads belong to nobody until someone
 * takes them (automatic hand-out is off since 21 Dec 2026), so a list that opened
 * on Mine showed a salesperson nothing.
 */
export const FIRST_LEAD_VIEW = 'all' as const;

/** What an empty list says. `seeFree`: offer the leads nobody has taken. */
export function emptyLeads(view: 'all' | 'free' | 'mine' | 'resolved' | 'overdue' | 'today', filtered = false): { text: string; seeFree: boolean } {
  if (view === 'overdue' || view === 'today') return { text: 'Nothing due. Well done.', seeFree: false };
  if (view === 'resolved') return { text: filtered ? 'No resolved leads match.' : 'No resolved leads here yet.', seeFree: false };
  if (view === 'mine') {
    return {
      text: filtered
        ? 'None of your leads match. New leads nobody has taken yet are under Free.'
        : 'You are not following up on any lead yet. New leads nobody has taken yet are under Free.',
      seeFree: true,
    };
  }
  if (filtered) return { text: 'No leads match. Try fewer words or clear the filters.', seeFree: false };
  return { text: view === 'free' ? 'Every open lead has someone following up.' : 'No leads yet.', seeFree: false };
}

export const FOLLOW_UP_NOTE_MAX = 500;
/** Meta leads: these end the follow-ups, so no "next follow-up by" is asked. */
export const CLOSING_STATUSES: readonly FollowUpStatus[] = ['converted', 'not_interested'];
export const LATE_REASON_MIN = 5;

export type FollowUpForm = {
  status: FollowUpStatus | '';
  note: string;
  /** ISO instant, '' when not picked. */
  nextAt: string;
  lateReason: string;
  /** Coupon leads only: why they did not buy, '' when not picked. */
  noBuyReason?: string;
};

export type FollowUpRules = {
  /** An open lead gets a "next follow-up by" time. */
  hasDeadline: boolean;
  /** The current deadline passed with no reason given. */
  lateReasonNeeded: boolean;
  /** A coupon lead: the server's reasons for not buying. */
  noBuyReasons?: readonly NoBuyReason[];
};
/** They spoke to the customer, so the reason is known: it must be picked. */
const REASON_NEEDED: readonly FollowUpStatus[] = ['responded', 'not_interested'];
export const asksNoBuy = (f: Pick<FollowUpForm, 'status'>, r: FollowUpRules) => !!r.noBuyReasons?.length && !!f.status && f.status !== 'converted';
export const mustNoBuy = (f: Pick<FollowUpForm, 'status'>, r: FollowUpRules) => asksNoBuy(f, r) && REASON_NEEDED.includes(f.status as FollowUpStatus);

export const asksNextDate = (f: Pick<FollowUpForm, 'status'>, r: FollowUpRules) =>
  r.hasDeadline && !!f.status && !CLOSING_STATUSES.includes(f.status);

/** The first thing still missing, in plain words — or null when the form can be sent. */
export function followUpProblem(f: FollowUpForm, r: FollowUpRules): string | null {
  if (!f.status) return 'Pick how the follow-up went.';
  if (f.status === 'other' && !f.note.trim()) return 'Type what happened.';
  if (mustNoBuy(f, r) && !f.noBuyReason) return 'Pick why they did not buy.';
  if (asksNoBuy(f, r) && !f.note.trim() && r.noBuyReasons?.find((x) => x.key === f.noBuyReason)?.needsNote) return 'Type the reason in the note.';
  if (f.note.trim().length > FOLLOW_UP_NOTE_MAX) return `Keep the note under ${FOLLOW_UP_NOTE_MAX} characters.`;
  if (asksNextDate(f, r) && !f.nextAt) return 'Pick when the next follow-up is due.';
  if (r.hasDeadline && r.lateReasonNeeded && f.lateReason.trim().length < LATE_REASON_MIN) return 'Say why this follow-up is late.';
  return null;
}

// ── "next follow-up by" choices, in India time whatever the phone's clock zone ──
// The server moves a time outside office hours to the
// next opening, so these only need to be sensible, not exact.

const IST_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const istMidnight = (now: Date) => now.getTime() - ((now.getTime() + IST_MS) % DAY_MS);
const istHour = (now: Date) => ((now.getTime() + IST_MS) % DAY_MS) / 3_600_000;
export const istAt = (now: Date, days: number, hour: number, minute = 0) =>
  new Date(istMidnight(now) + days * DAY_MS + (hour * 60 + minute) * 60_000);

export type NextChoice = { key: string; label: string; at: Date };

export function nextChoices(now: Date = new Date(), closing = '17:00'): NextChoice[] {
  const out: NextChoice[] = [{ key: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 60 * 60_000) }];
  // An hour before closing: a time at closing would move to the next opening.
  const evening = Number(closing.slice(0, 2)) - 1;
  if (istHour(now) < evening - 1) out.push({ key: 'evening', label: `This evening ${evening - 12} pm`, at: istAt(now, 0, evening) });
  out.push({ key: 'tomorrow', label: 'Tomorrow 11 am', at: istAt(now, 1, 11) });
  out.push({ key: 'three', label: 'In 3 days', at: istAt(now, 3, 11) });
  return out;
}

/**
 * When a Meta lead came in (India time). Its product is the ad form's name, which can
 * carry an older date ("Ford form 05/12/2026"), so the row must say this itself.
 */
export function cameIn(l: Pick<MetaLead, 'leadDate' | 'dateRaw' | 'dateHasTime'>, now: Date | number = Date.now()): string {
  if (!l.leadDate || Number.isNaN(Date.parse(l.leadDate))) return l.dateRaw ? `Date in the sheet: ${l.dateRaw}` : 'No date';
  const [day, time] = formatWhen(l.leadDate, now).split(', ');
  const year = istDate(new Date(l.leadDate)).slice(0, 4);
  const label = year === istDate(now).slice(0, 4) ? day : `${day} ${year}`;
  return `Came in ${label === 'Today' ? 'today' : label}${l.dateHasTime ? `, ${time}` : ''}`;
}

/** "Due 3 Dec, 4:30 pm" / "Overdue by 2 h" — the Meta lead's deadline in one line. */
export function deadlineLine(n: { at: string; overdue: boolean; overdueMinutes?: number } | null | undefined, fmt: (iso: string) => string): string {
  if (!n) return '';
  if (n.overdue) {
    // Website leads carry no minutes.
    if (n.overdueMinutes == null) return `Overdue since ${fmt(n.at)}`;
    const m = Math.max(0, Math.round(n.overdueMinutes));
    const by = m >= 1440 ? `${Math.floor(m / 1440)} d` : m >= 60 ? `${Math.floor(m / 60)} h` : `${m} min`;
    return `Overdue by ${by}`;
  }
  return `Next follow-up ${fmt(n.at)}`;
}

/**
 * Website-lead sources, the same tabs as RV web's Follow-ups screen
 * (Front-end/web/src/components/staff/followups/followUpTabs.ts). `source` is the
 * leads list's ?source= (the server checks each name); '' = every website lead.
 */
export const LEAD_SOURCES: readonly { value: string; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'whatsapp_chat', label: 'Rexa' },
  { value: 'consultation', label: 'Project enquiries' },
  { value: 'payment_failed,payment_cancelled', label: 'Failed at checkout' },
  { value: 'payment_pending', label: 'Stuck at payment' },
  { value: 'cart_abandoned', label: 'Abandoned cart' },
  { value: 'order_cancelled', label: 'Cancelled orders' },
];

/** Moving a Meta lead's follow-up needs a reason (server config/leadConstants.js META_LEAD_REASON_MIN / _MAX). */
export const MOVE_REASON_MIN = 5;
export const MOVE_REASON_MAX = 500;
export const moveReasonOk = (text: string): boolean => text.replace(/\s+/g, ' ').trim().length >= MOVE_REASON_MIN;
