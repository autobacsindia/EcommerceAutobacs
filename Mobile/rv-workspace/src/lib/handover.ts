/**
 * Handover display rules — the same as RV web's components/handover/types.ts
 * (timing) and HandoverDetail (who may edit the note on the phone). Pure, tested.
 */
import type { Departure, HandoverWork } from '../api/desk';
import type { Tone } from '../ui';
import { isRichText } from './richText';

/** "3 days left", "Last day is today", "Access removed"… with a chip tone. */
export function timing(d: Pick<Departure, 'status' | 'daysLeft'>): { label: string; tone: Tone } {
  if (d.status === 'left') return { label: 'Access removed', tone: 'grey' };
  if (d.status === 'cancelled') return { label: 'Cancelled', tone: 'grey' };
  if (d.daysLeft < 0) return { label: 'Last day has passed', tone: 'bad' };
  if (d.daysLeft === 0) return { label: 'Last day is today', tone: 'bad' };
  if (d.daysLeft <= 3) return { label: `${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} left`, tone: 'warn' };
  return { label: `${d.daysLeft} days left`, tone: 'info' };
}

/**
 * The note and responsibilities are edited on the phone as plain text — but only
 * while both ARE plain text. Saving plain text over RV web's formatted text would
 * drop its lists and headings, so a formatted note stays read-only here.
 */
export function noteEditableOnPhone(d: Pick<Departure, 'can' | 'note' | 'responsibilities'>): boolean {
  return d.can.writeNote === true && !isRichText(d.note ?? '') && !isRichText(d.responsibilities ?? '');
}

/** What the "Start handover" press moves (orders stay under the leaver's name). */
export function itemsToMove(w: Pick<HandoverWork, 'work'>): number {
  return w.work.tasks.length + w.work.leads.length + w.work.quotations.length + w.work.lessons.length;
}

/** "2 Dec 2026" for a 'YYYY-MM-DD' day, without shifting across time zones. */
export function dayLabel(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** The server keeps a reason of up to 1,000 characters. */
export const REASON_MAX = 1000;

/** What stops a resignation from being saved ('' = fine), as on RV web. The server checks the dates again. */
export function departureProblem(f: { resignedOn: string; lastDay: string }, resignedNeeded = true): string {
  if (resignedNeeded && !f.resignedOn) return 'Choose when they resigned.';
  if (!f.lastDay) return 'Choose their last day.';
  if (f.resignedOn && f.lastDay < f.resignedOn) return 'The last day cannot be before the resignation date.';
  return '';
}
