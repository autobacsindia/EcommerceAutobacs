/**
 * "Messages sent to customers" (RV web /admin/customer-messages, marketing
 * area customer-messages; owner 2026-12-08) — READ ONLY.
 *
 *   GET /customer-messages?channel&status&q&order&day|month|from&to&cursor
 *
 * Every email and WhatsApp message to a customer, newest first, with whether it
 * went and — when it did not — why, in plain words (the server writes them).
 * Admins and the marketing team only (server adminOrMarketing → 403 for
 * anyone else). Nothing here sends, re-sends or changes a message. Keyset
 * pages; the log only keeps 90 days.
 */
import { addDays, formatMonth } from '../lib/dates';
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

export type MessagePeriod = '' | 'today' | 'yesterday' | 'week' | 'month' | 'day' | 'oneMonth' | 'between';
export type MessageFilters = {
  channel: '' | MessageChannel;
  status: '' | MessageState;
  /** Email, phone or part of a name. */
  q: string;
  /** '' = everything kept (90 days). All in India time. */
  period: MessagePeriod;
  /** For 'day' (YYYY-MM-DD), 'oneMonth' (YYYY-MM) and 'between' (either end may be left out). */
  day?: string;
  month?: string;
  from?: string;
  to?: string;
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

/** RV web's period choices. */
export const MESSAGE_PERIODS: { value: Exclude<MessagePeriod, ''>; label: string }[] = [
  { value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: 'week', label: 'Last 7 days' }, { value: 'month', label: 'This month' },
  { value: 'day', label: 'One day' }, { value: 'oneMonth', label: 'One month' }, { value: 'between', label: 'Between two dates' },
];

/** The months the 90-day log can still hold, newest first. */
export function messageMonths(today = istToday()): { value: string; label: string }[] {
  const first = addDays(today, -90).slice(0, 7);
  const out: { value: string; label: string }[] = [];
  for (let m = today.slice(0, 7); m >= first; m = addDays(`${m}-01`, -1).slice(0, 7)) out.push({ value: m, label: formatMonth(m) });
  return out;
}

/** What the period sends. A period whose date is not picked yet narrows nothing. */
function periodQuery(f: MessageFilters, today: string): [string, string][] {
  switch (f.period) {
    case 'today': return [['day', today]];
    case 'yesterday': return [['day', addDays(today, -1)]];
    case 'week': return [['from', addDays(today, -6)], ['to', today]];
    case 'month': return [['month', today.slice(0, 7)]];
    case 'day': return f.day ? [['day', f.day]] : [];
    case 'oneMonth': return f.month ? [['month', f.month]] : [];
    case 'between': return ([['from', f.from ?? ''], ['to', f.to ?? '']] as [string, string][]).filter(([, v]) => v);
    default: return [];
  }
}

/** The query RV web's page sends for these filters. Pure, tested. */
export function messagesPath(f: MessageFilters, cursor: string | null, now = new Date()): string {
  const day = istToday(now);
  const parts: [string, string][] = [];
  if (f.channel) parts.push(['channel', f.channel]);
  if (f.status) parts.push(['status', f.status]);
  if (f.q.trim()) parts.push(['q', f.q.trim().slice(0, 80)]);
  parts.push(...periodQuery(f, day));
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
  test: { label: 'Test mode', tone: 'grey' },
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
