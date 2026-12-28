/**
 * "Messages sent to customers" (RV web /admin/customer-messages, marketing
 * area customer-messages; owner 2026-12-08) — READ ONLY.
 *
 *   GET /customer-messages?channel&status&q&order&day|month&cursor
 *
 * Every email and WhatsApp message to a customer, newest first, with whether it
 * went and — when it did not — why, in plain words (the server writes them).
 * Admins and the marketing team only (server adminOrMarketing → 403 for
 * anyone else). Nothing here sends, re-sends or changes a message. Keyset
 * pages; the log only keeps 90 days.
 */
import type { Http } from './http';

export type MessageChannel = 'email' | 'whatsapp';
export type MessageState = 'sent' | 'failed' | 'skipped' | 'retrying' | 'test';

export type CustomerMessage = {
  id: string;
  at: string;
  channel: MessageChannel;
  type: string;
  typeLabel: string;
  status: MessageState;
  /** WhatsApp only: accepted | sent | delivered | read | failed. */
  delivery: string | null;
  /** Why it did not go, in plain words (null when it went). */
  reason: string | null;
  /** The provider's own words, when the plain reason is a summary. */
  detail: string | null;
  attempts: number;
  to: string | null;
  /** The email subject or the WhatsApp template name — never the body. */
  about: string | null;
  customer: { id: string | null; name: string | null; email: string | null; phone: string | null };
  order: { id: string; ref: string } | null;
};

export type MessageCounts = { sent: number; failed: number; skipped: number; retrying: number; test: number; total: number };

export type CustomerMessagesPage = {
  messages: CustomerMessage[];
  nextCursor: string | null;
  /** First page only. */
  counts?: MessageCounts;
  historyDays?: number;
  types?: { value: string; label: string }[];
  today?: string;
};

export type MessageFilters = {
  channel: '' | MessageChannel;
  status: '' | 'sent' | 'failed' | 'skipped';
  /** Email, phone or part of a name. */
  q: string;
  /** '' = everything kept (90 days); 'today'; 'month' = this month (India time). */
  period: '' | 'today' | 'month';
  /** Order number, its own box as on RV web. */
  order?: string;
  type?: string;
  sort?: '' | 'oldest';
};

export const NO_MESSAGE_FILTERS: MessageFilters = { channel: '', status: '', q: '', period: '' };

/** India date today, YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** The query RV web's page sends for these filters. Pure, tested. */
export function messagesPath(f: MessageFilters, cursor: string | null, now = new Date()): string {
  const day = istToday(now);
  const parts: [string, string][] = [];
  if (f.channel) parts.push(['channel', f.channel]);
  if (f.status) parts.push(['status', f.status]);
  if (f.q.trim()) parts.push(['q', f.q.trim().slice(0, 80)]);
  if (f.period === 'today') parts.push(['day', day]);
  if (f.period === 'month') parts.push(['month', day.slice(0, 7)]);
  if (f.order?.trim()) parts.push(['order', f.order.trim().slice(0, 40)]);
  if (f.type) parts.push(['type', f.type]);
  if (f.sort) parts.push(['sort', f.sort]);
  if (cursor) parts.push(['cursor', cursor]);
  const qs = parts.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `/customer-messages${qs ? `?${qs}` : ''}`;
}

export const MESSAGE_STATE: Record<MessageState, { label: string; tone: 'ok' | 'bad' | 'warn' | 'grey' | 'info' }> = {
  sent: { label: 'Sent', tone: 'ok' },
  failed: { label: 'Failed', tone: 'bad' },
  skipped: { label: 'Not sent', tone: 'warn' },
  retrying: { label: 'Trying again', tone: 'info' },
  test: { label: 'Test (not sent)', tone: 'grey' },
};

export interface CustomerMessagesApi {
  list(f: MessageFilters, cursor: string | null): Promise<CustomerMessagesPage>;
}

export function createCustomerMessagesApi(http: Http): CustomerMessagesApi {
  return { list: (f, cursor) => http.get<CustomerMessagesPage>(messagesPath(f, cursor)) };
}

// ── demo (EXPO_PUBLIC_WS_MOCK=1) ─────────────────────────────────────────────

const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const DEMO: CustomerMessage[] = [
  { id: 'm1', at: ago(1), channel: 'whatsapp', type: 'order_shipped', typeLabel: 'Order shipped', status: 'sent', delivery: 'read', reason: null, detail: null, attempts: 1, to: '+919800000041', about: 'order_shipped_v2', customer: { id: 'u1', name: 'Meera S', email: null, phone: '+919800000041' }, order: { id: 'o2', ref: 'AB-10377' } },
  { id: 'm2', at: ago(2), channel: 'email', type: 'order_confirmed', typeLabel: 'Order confirmed', status: 'failed', delivery: null, reason: 'The address or number does not accept messages.', detail: 'Mailbox does not exist', attempts: 3, to: 'ravi@exmaple.com', about: 'Your Autobacs order AB-10391 is confirmed', customer: { id: 'u2', name: 'Ravi P', email: 'ravi@exmaple.com', phone: null }, order: { id: 'o3', ref: 'AB-10391' } },
  { id: 'm3', at: ago(5), channel: 'whatsapp', type: 'out_for_delivery', typeLabel: 'Out for delivery', status: 'skipped', delivery: null, reason: 'The customer has no mobile number on the order.', detail: null, attempts: 1, to: null, about: null, customer: { id: null, name: 'Shree Motors', email: 'accounts@shree.example', phone: null }, order: { id: 'o4', ref: 'AB-10402' } },
  { id: 'm4', at: ago(26), channel: 'email', type: 'password_reset', typeLabel: 'Password reset link', status: 'sent', delivery: null, reason: null, detail: null, attempts: 1, to: 'anil@example.com', about: 'Reset your password', customer: { id: 'u4', name: 'Anil K', email: 'anil@example.com', phone: null }, order: null },
];

export function createMockCustomerMessagesApi(): CustomerMessagesApi {
  return {
    async list(f) {
      await new Promise((r) => setTimeout(r, 250));
      const base = DEMO.filter((m) => (!f.channel || m.channel === f.channel)
        && (!f.q.trim() || `${m.customer.name} ${m.customer.email} ${m.customer.phone}`.toLowerCase().includes(f.q.trim().toLowerCase()))
        && (f.period !== 'today' || Date.now() - new Date(m.at).getTime() < 24 * 3600_000));
      const counts: MessageCounts = { sent: 0, failed: 0, skipped: 0, retrying: 0, test: 0, total: base.length };
      for (const m of base) counts[m.status] += 1;
      return { messages: f.status ? base.filter((m) => m.status === f.status) : base, nextCursor: null, counts, historyDays: 90, today: istToday() };
    },
  };
}
