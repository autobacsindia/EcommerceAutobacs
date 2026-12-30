/**
 * Words and small rules for the admin's customer desk: support tickets, product
 * reviews, stock requests (RV web admin/support, /reviews, /stock-requests).
 * Pure, tested in tests/adminDesk.test.ts. The server checks every step again.
 */
import type { ReviewRow, Ticket, TicketMessage } from '../api/adminDesk';
import { sameWords } from './sendOnce';

type Tone = 'info' | 'warn' | 'ok' | 'grey' | 'bad';

export const TICKET_STATUS: Record<string, { label: string; tone: Tone }> = {
  new: { label: 'New', tone: 'info' }, open: { label: 'Open', tone: 'warn' }, pending_customer: { label: 'Awaiting customer', tone: 'info' },
  on_hold: { label: 'On hold', tone: 'grey' }, resolved: { label: 'Resolved', tone: 'ok' }, closed: { label: 'Closed', tone: 'grey' },
};
export const TICKET_PRIORITY: Record<string, string> = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const TICKET_CHANNEL: Record<string, string> = {
  email: 'Email', web_form: 'Contact form', product_question: 'Product question', review: 'Review', return: 'Return', admin: 'Created by agent',
};
export type TicketTab = 'open' | 'unassigned' | 'pending_customer' | 'resolved' | 'all';
export const TICKET_TABS: { value: TicketTab; label: string }[] = [
  { value: 'open', label: 'Open' }, { value: 'unassigned', label: 'Unassigned' }, { value: 'pending_customer', label: 'Awaiting customer' }, { value: 'resolved', label: 'Resolved' }, { value: 'all', label: 'All' },
];
/** "Unassigned" is about the person, not the status: RV web sends both. */
export const ticketQuery = (tab: TicketTab): Record<string, string> => (tab === 'all' ? {} : tab === 'unassigned' ? { assignee: 'unassigned', status: 'open' } : { status: tab });

/** Server config/supportPolicy TICKET_TRANSITIONS, so a step it would refuse is not offered. */
const NEXT: Record<string, string[]> = {
  new: ['open', 'pending_customer', 'on_hold', 'resolved', 'closed'],
  open: ['pending_customer', 'on_hold', 'resolved', 'closed'],
  pending_customer: ['open', 'on_hold', 'resolved', 'closed'],
  on_hold: ['open', 'pending_customer', 'resolved', 'closed'],
  resolved: ['open', 'closed'],
  closed: ['open'],
};
export const nextStatuses = (status: string) => (NEXT[status] ?? []).map((value) => ({ value, label: TICKET_STATUS[value].label }));

/** The first reply is late (RV web isBreached). */
export const replyLate = (t: Pick<Ticket, 'firstResponseDueAt' | 'firstRespondedAt'>, now: number) =>
  !t.firstRespondedAt && !!t.firstResponseDueAt && new Date(t.firstResponseDueAt).getTime() < now;

/**
 * Messages of ours that carry these words. An emailed reply is saved with a
 * greeting and a signature around it, so it is looked for inside the text; a
 * note is saved as typed.
 */
export function sentIds(messages: TicketMessage[], text: string, internal: boolean): string[] {
  const words = sameWords(text);
  return messages
    .filter((m) => m.direction === 'outbound' && (m.visibility === 'internal') === internal)
    .filter((m) => (internal ? sameWords(m.bodyText) === words : sameWords(m.bodyText).includes(words)))
    .map((m) => m._id);
}
/** An emailed reply is only written to the ticket once the mail has left. */
export const REPLY_SETTLE_MS = 2 * 60_000;

export const reviewerName = (r: ReviewRow) => r.guestName || r.user?.name || 'Customer';
export const stars = (n: number) => `${n} out of 5`;

export const STOCK_TEXT: Record<string, string> = { in: 'In stock', low: 'Low', out: 'Out of stock', backorder: 'Backorder' };
