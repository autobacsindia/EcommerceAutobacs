import { instagramChatHref } from '@/components/staff/instagram/replyTime';

/** The GTM sales inbox: types and small helpers (the API is GET /staff/sales-inbox). */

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
  /** Instagram handle, when the person came from Instagram. */
  username?: string;
  preview: string;
  at: string | null;
  status: InboxStatus;
  owner: { name: string; mine: boolean } | null;
  /** Someone owes this customer something: a reply, a call back. */
  waiting: boolean;
  followUp: string | null;
  /** The next follow-up the team set has passed (website and Meta leads). Absent from an older server. */
  overdue?: boolean;
  /** Instagram: until when the panel may reply, null = over. Absent from an older server and on other rows. */
  replyUntil?: string | null;
  /** On "All": the other sources the same person came from on this page. */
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
  /** Follow-ups past their "next follow-up by": mine, or everyone's for the head and admin. */
  overdue?: Partial<Record<'website' | 'meta', number>>;
}

export const INBOX_TABS: ReadonlyArray<{ key: InboxTab; label: string; hint: string }> = [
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

/** Instagram shows only while the server reads Instagram messages: it then sends a count for it. */
export const visibleTabs = (counts: InboxCounts['tabs']) => INBOX_TABS.filter((t) => t.key !== 'instagram' || counts.instagram !== undefined);

export const isInboxTab = (v: string | null | undefined): v is InboxTab => INBOX_TABS.some((t) => t.key === v);

/** The tab badge text: nothing for 0, "99+" at the cap. */
export function badgeText(n: number | undefined, cap: number): string {
  if (!n || n <= 0) return '';
  return n >= cap ? `${cap - 1}+` : String(n);
}

export function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (/^\d/.test(words[0])) return '#';
  return (words[0][0] + (words[1]?.[0] ?? '')).toUpperCase();
}

/** A steady colour per person, so the same customer always has the same avatar. */
const AVATAR = ['bg-teal-700', 'bg-violet-600', 'bg-amber-700', 'bg-pink-700', 'bg-emerald-800', 'bg-blue-700', 'bg-slate-700', 'bg-cyan-700'];
export function avatarClass(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return AVATAR[h % AVATAR.length];
}

export const KIND_BADGE: Record<InboxKind, { letter: string; className: string; label: string }> = {
  whatsapp: { letter: 'W', className: 'bg-green-600', label: 'WhatsApp' },
  instagram: { letter: 'I', className: 'bg-pink-600', label: 'Instagram' },
  meta: { letter: 'f', className: 'bg-blue-600', label: 'Meta ads' },
  call: { letter: '☎', className: 'bg-violet-600', label: 'Call' },
  website: { letter: '⌂', className: 'bg-[#0A5C33]', label: 'Website' },
  partner: { letter: 'P', className: 'bg-amber-700', label: 'Partner' },
};

export const STATUS_CHIP: Record<InboxStatus, { text: string; className: string } | null> = {
  new: { text: 'New', className: 'bg-blue-100 text-blue-800' },
  follow_up: { text: 'Follow-up', className: 'bg-amber-100 text-amber-900' },
  won: { text: 'Won', className: 'bg-emerald-100 text-emerald-800' },
  lost: { text: 'Resolved', className: 'bg-gray-100 text-gray-600' },
  needs_reply: { text: 'Needs reply', className: 'bg-red-100 text-red-800' },
  call_back: { text: 'Call back', className: 'bg-red-100 text-red-800' },
  missed: { text: 'Missed', className: 'bg-red-50 text-red-700' },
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

/** Where the full record lives today (the separate screens stay until the inbox replaces them). */
export function recordHref(row: InboxRow): string {
  switch (row.kind) {
    case 'meta': return `/team/meta-leads?id=${encodeURIComponent(row.id)}`;
    case 'call': return '/team/calls';
    case 'instagram': return instagramChatHref(row.id);
    case 'whatsapp': return `/team/whatsapp-chats?phone=${encodeURIComponent(row.id)}`;
    default: return `/team/leads?id=${encodeURIComponent(row.id)}`;
  }
}
