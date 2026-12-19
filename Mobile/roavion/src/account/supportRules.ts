/**
 * Support requests ("Your requests" on the website's /support page). Shapes come
 * from Back-end/server/routes/support.js, which sends the customer only the
 * public fields of their own tickets.
 */

export const SUPPORT_HOURS_LABEL = 'Mon–Sat, 10:00 AM – 6:00 PM IST';

export type TicketStatus = 'new' | 'open' | 'pending_customer' | 'on_hold' | 'resolved' | 'closed';

/** Same words as the website. */
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  new: 'New',
  open: 'In progress',
  pending_customer: 'Awaiting your reply',
  on_hold: 'On hold',
  resolved: 'Resolved',
  closed: 'Closed',
};

export type TicketTone = 'gold' | 'green' | 'grey';

export function ticketStatus(status: string): { label: string; tone: TicketTone } {
  const label = TICKET_STATUS_LABEL[status as TicketStatus] ?? 'Open';
  const tone: TicketTone = status === 'pending_customer' ? 'gold' : status === 'resolved' || status === 'closed' ? 'grey' : 'green';
  return { label, tone };
}

/** The website hides "Reply" on a closed ticket (a new message starts a new request). */
export const canReply = (status: string): boolean => status !== 'closed';

export interface Ticket {
  reference: string;
  subject: string;
  status: string;
  createdAt: string;
  lastMessageAt: string;
  messageCount: number;
}

export interface TicketMessage {
  fromUs: boolean;
  author: string;
  body: string;
  at: string;
  attachmentCount: number;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function toTicket(raw: unknown): Ticket | null {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const reference = r ? str(r.reference) : '';
  if (!r || !reference) return null;
  return {
    reference,
    subject: str(r.subject) || 'Support request',
    status: str(r.status) || 'new',
    createdAt: str(r.createdAt),
    lastMessageAt: str(r.lastMessageAt) || str(r.createdAt),
    messageCount: typeof r.messageCount === 'number' ? r.messageCount : 0,
  };
}

export function toTicketMessage(raw: unknown): TicketMessage | null {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!r) return null;
  const author = r.author && typeof r.author === 'object' ? (r.author as Record<string, unknown>) : {};
  const fromUs = author.isAgent === true || r.direction === 'outbound';
  return {
    fromUs,
    author: fromUs ? str(author.name) || 'Autobacs support' : 'You',
    body: str(r.bodyText).trim(),
    at: str(r.createdAt),
    attachmentCount: typeof r.attachmentCount === 'number' ? r.attachmentCount : 0,
  };
}
