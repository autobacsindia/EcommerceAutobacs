/**
 * The GTM sales inbox (RV web /team/sales-inbox, components/staff/salesInbox):
 * every lead source in one WhatsApp-style list — the shapes of
 * GET /staff/sales-inbox (Back-end services/salesInboxService.js,
 * reviewAskService.js) and the pure rules for the phone. Tested in
 * tests/salesInbox.test.ts.
 */
import type { Href } from 'expo-router';

export type InboxTab = 'all' | 'whatsapp' | 'instagram' | 'meta' | 'calls' | 'website' | 'partners' | 'reviews' | 'resolved';
export type InboxView = 'all' | 'mine';
export type InboxKind = 'website' | 'partner' | 'meta' | 'whatsapp' | 'instagram' | 'call';
export type InboxStatus = 'new' | 'follow_up' | 'won' | 'lost' | 'needs_reply' | 'chat' | 'call_back' | 'missed' | 'call';

export interface InboxRow {
  key: string;
  kind: InboxKind;
  id: string;
  name: string;
  phone: string | null;
  preview: string;
  at: string | null;
  status: InboxStatus;
  owner: { name: string; mine: boolean } | null;
  waiting: boolean;
  followUp: string | null;
  overdue?: boolean;
  also?: InboxKind[];
}

export interface InboxPage {
  rows: InboxRow[];
  nextCursor: string | null;
  tab: InboxTab;
  view: InboxView;
  sources: string[];
  searchSkipsCalls: boolean;
}

export interface InboxCounts {
  tabs: Partial<Record<InboxTab, number>>;
  cap: number;
  newDays: number;
  overdue?: Partial<Record<'website' | 'meta', number>>;
}

export type LastAsk = { byName: string; at: string; via: 'call' | 'whatsapp'; count: number };
export interface ReviewRow {
  key: string;
  kind: 'review';
  id: string;
  orderRef: string;
  name: string;
  /** 10 digits, no +91 (the server's normalizePhone). */
  phone: string;
  deliveredAt: string | null;
  at: string;
  lastAsk: LastAsk | null;
}
export interface ReviewPage { rows: ReviewRow[]; nextCursor: string | null; maxAsks: number }

/** How often the badges and the list check for new leads — RV web's INBOX_REFRESH_MS. */
export const INBOX_REFRESH_MS = 30_000;

export const INBOX_TABS: readonly { key: InboxTab; label: string; hint: string }[] = [
  { key: 'all', label: 'All', hint: 'Every lead, newest first.' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Customer chats. The red number is chats that need a person.' },
  { key: 'instagram', label: 'Instagram', hint: 'Instagram messages. The red number is chats that need a person.' },
  { key: 'meta', label: 'Meta ads', hint: 'Meta lead forms. The red number is new forms nobody has taken; amber is follow-ups past their time.' },
  { key: 'calls', label: 'Calls', hint: 'Exotel calls. The red number is calls waiting for a call back.' },
  { key: 'website', label: 'Website', hint: 'Checkout, cart, enquiry and quote leads. The red number is new ones nobody has taken; amber is follow-ups past their time.' },
  { key: 'partners', label: 'Partners', hint: 'Garages and dealers who applied to partner with us.' },
  { key: 'reviews', label: 'Reviews', hint: 'Delivered customers with no Google review on file. The red number is customers still to ask. Ask them, then upload the screenshot.' },
  { key: 'resolved', label: 'Resolved', hint: 'Leads and chats the team has closed. Open one to see its history or to open it again.' },
];

const enc = encodeURIComponent;

export function inboxListPath(o: { tab: InboxTab; view: InboxView; q?: string; cursor?: string | null }): string {
  const qs = new URLSearchParams({ tab: o.tab });
  if (o.view === 'mine') qs.set('view', 'mine');
  if (o.q?.trim()) qs.set('q', o.q.trim());
  if (o.cursor) qs.set('cursor', o.cursor);
  return `/staff/sales-inbox?${qs}`;
}
export const reviewListPath = (cursor?: string | null) => `/staff/sales-inbox/reviews${cursor ? `?cursor=${enc(cursor)}` : ''}`;
export const reviewAskedPath = (orderId: string) => `/staff/sales-inbox/reviews/${enc(orderId)}/asked`;

/** The tab badge text: nothing for 0, "99+" at the cap. */
export function badgeText(n: number | undefined, cap: number): string {
  if (!n || n <= 0) return '';
  return n >= cap ? `${cap - 1}+` : String(n);
}

export const KIND_LABEL: Record<InboxKind, string> = {
  whatsapp: 'WhatsApp', instagram: 'Instagram', meta: 'Meta ads', call: 'Call', website: 'Website', partner: 'Partner',
};
export const KIND_ICON: Record<InboxKind, string> = {
  whatsapp: 'logo-whatsapp', instagram: 'logo-instagram', meta: 'logo-facebook', call: 'call', website: 'globe-outline', partner: 'construct-outline',
};

/**
 * The server may add a lead source before the app knows it (it did with Instagram).
 * Such a row still shows, under a plain name, and never opens the wrong record.
 */
export const kindLabel = (kind: string): string => KIND_LABEL[kind as InboxKind] ?? 'New source';
export const kindIcon = (kind: string): string => KIND_ICON[kind as InboxKind] ?? 'chatbubble-ellipses-outline';

export type ChipTone = 'info' | 'warn' | 'ok' | 'grey' | 'bad';
export const STATUS_CHIP: Record<InboxStatus, { text: string; tone: ChipTone } | null> = {
  new: { text: 'New', tone: 'info' },
  follow_up: { text: 'Follow-up', tone: 'warn' },
  won: { text: 'Won', tone: 'ok' },
  lost: { text: 'Resolved', tone: 'grey' },
  needs_reply: { text: 'Needs reply', tone: 'bad' },
  call_back: { text: 'Call back', tone: 'bad' },
  missed: { text: 'Missed', tone: 'bad' },
  chat: null,
  call: null,
};

/** "6:00 PM" today, "Yesterday", else "17/12/26" — the way WhatsApp shows it (India time). */
export function rowTime(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => x.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
  if (day(d) === day(now)) return d.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  if (day(d) === day(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** The grey line under a row: whose it is, and the other sources the same person came from. */
export function ownerLine(row: Pick<InboxRow, 'owner' | 'also'>): string {
  const who = row.owner ? (row.owner.mine ? 'Yours' : row.owner.name) : '';
  const also = row.also?.length ? `also ${row.also.map(kindLabel).join(', ')}` : '';
  return [who, also].filter(Boolean).join(' · ');
}

/**
 * Where a row opens in the app — the same record RV web opens beside the list:
 * a WhatsApp chat, the website / partner lead card, the Meta lead card, or Calls
 * (recording and Called back live there). Null: a source this app does not know yet.
 */
export function inboxTarget(row: Pick<InboxRow, 'kind' | 'id'>): Href | null {
  switch (row.kind) {
    case 'whatsapp': return { pathname: '/whatsapp-chat/[phone]', params: { phone: row.id } };
    case 'instagram': return { pathname: '/instagram-chat/[id]', params: { id: row.id } };
    case 'meta': return { pathname: '/meta-leads/[id]', params: { id: row.id } };
    case 'call': return '/calls';
    case 'website':
    case 'partner': return { pathname: '/leads/[id]', params: { id: row.id } };
    default: return null;
  }
}

/** "Called by Anu, 18 Dec, 4:10 pm". */
export function askedText(a: LastAsk, fmt: (iso: string) => string): string {
  return `${a.via === 'call' ? 'Called' : 'Messaged'} by ${a.byName || 'someone'}, ${fmt(a.at)}`;
}

/** A review row's 10-digit number as the chat key RV web uses (+91…). */
export const reviewChatPhone = (phone: string) => `+91${phone}`;
