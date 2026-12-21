/**
 * Words and labels for the chat screens. Pure (tests/format.test.ts); dates in
 * the phone's own time zone, India-style.
 */
import type { Channel, Message } from '../api/types';
import { plainText } from './richText';

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function clock(iso: string | Date): string {
  const d = new Date(iso);
  let h = d.getHours();
  const m = d.getMinutes();
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Chats list: "4:05 pm" today, "Yesterday", a weekday this week, else "3 Nov". */
export function listTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (sameDay(d, now)) return clock(d);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  const diffDays = (now.getTime() - d.getTime()) / 86_400_000;
  if (diffDays < 7 && diffDays > 0) return DAYS[d.getDay()];
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

/** Day divider in a chat: "Today", "Yesterday", "Mon, 3 Nov". */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (sameDay(d, now)) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

/** "last seen today at 9:41 am" ('' when unknown). */
export function lastSeenLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  const day = dayLabel(iso, now);
  return `last seen ${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day} at ${clock(new Date(iso))}`;
}

/** The same, short enough for the chat header beside the call buttons: "last seen 9:41 am", "last seen yesterday". */
export function lastSeenShort(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  const when = listTime(iso, now);
  return `last seen ${when === 'Yesterday' ? 'yesterday' : when}`;
}

export const dayKey = (iso: string): string => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** The grey line under a chat's name in the list. */
export function previewLine(c: Pick<Channel, 'lastPreview' | 'kind' | 'group'>): string {
  const p = c.lastPreview;
  if (!p) return 'No messages yet';
  if (p.deleted) return 'Message deleted';
  // The newest thing is an order update: it lives in Order updates, so the chat row just says so.
  if (p.by === UPDATES_BY && !p.mine) return '📦 New order update';
  const text = plainText(p.text || '') || '📎 File';
  if (p.mine) return `You: ${text}`;
  // In a 1-to-1 the name is the chat's own title; elsewhere say who wrote it.
  const oneToOne = c.kind === 'dm' && !c.group;
  return !oneToOne && p.by ? `${p.by.split(/\s+/)[0]}: ${text}` : text;
}

export function initials(name: string): string {
  const parts = name.replace(/^#/, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '')).toUpperCase();
}

/** A steady colour per name (the same person is always the same colour). */
const AVATAR = ['#0a5c33', '#1f4f99', '#9a5b00', '#7a2e8e', '#b42318', '#0e7490', '#4d5d1a', '#8a3b12'];
/** The same hues, lifted so a sender's name reads on a dark bubble (same index = same person). */
export const NAME_ON_DARK = ['#4cc38a', '#7fa8f0', '#e8a94a', '#c98fdc', '#ff8a7e', '#4fc3d9', '#a9c25a', '#e59a6a'];
const hashOf = (seed: string) => {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h;
};
export function avatarColor(seed: string): string {
  return AVATAR[hashOf(seed) % AVATAR.length];
}
/** A sender's name colour in a group chat: the avatar colour, or its lighter twin in dark mode. */
export function nameColor(seed: string, dark: boolean): string {
  const i = hashOf(seed) % AVATAR.length;
  return dark ? NAME_ON_DARK[i] : AVATAR[i];
}

export const unreadLabel = (n: number): string => (n > 99 ? '99+' : String(n));

/** Unread count a chat's badge shows (an "@mentions only" chat counts only those). */
/** Unread in the chat itself — automatic order updates are counted on their own tab. */
export const chatUnread = (c: Pick<Channel, 'unread' | 'unreadChat'>): number => c.unreadChat ?? c.unread;

/** Unread automatic order updates in a space (the Order updates tab). */
export const updatesUnread = (c: Pick<Channel, 'unreadUpdates'>): number => c.unreadUpdates ?? 0;

export const badgeCount = (c: Pick<Channel, 'notify' | 'unread' | 'unreadChat' | 'unreadMentions'>): number =>
  c.notify === 'mentions' ? c.unreadMentions : c.notify === 'off' ? 0 : chatUnread(c);

/** An automatic post (order paid, shipped, refund…) — shown only in Order updates, never in the chat. */
export const isOrderUpdate = (m: Pick<Message, 'kind'>): boolean => m.kind === 'system';

/** The server names automatic posts "Autobacs updates" in a chat's last-message preview. */
export const UPDATES_BY = 'Autobacs updates';

export function senderName(m: Pick<Message, 'kind' | 'sender'>): string {
  return m.kind === 'system' ? 'Autobacs update' : m.sender?.name ?? 'Former member';
}

export const isEditable = (m: Pick<Message, 'editableUntil'>, now = Date.now()): boolean =>
  !!m.editableUntil && new Date(m.editableUntil).getTime() > now;

/**
 * May I edit this message's text? My own, live, still inside its window, and
 * not a poll (people voted on the words they saw). A photo, file or forwarded
 * message counts too: its text is the caption, and one sent without a caption
 * can get one — the server allows any of these (chatService.editMessage).
 */
export const canEditMessage = (
  m: Pick<Message, 'kind' | 'sender' | 'deleted' | 'poll' | 'editableUntil' | 'pending'>,
  meId: string,
  now = Date.now(),
): boolean =>
  m.kind === 'user' && m.sender?.id === meId && !m.deleted && !m.pending && !m.poll && isEditable(m, now);

/**
 * Can this edit be saved? Text is required only when there is nothing else in
 * the message — a photo's caption may be cleared, a text-only message may not.
 */
export const editSavable = (text: string, m: Pick<Message, 'text' | 'attachments'>): boolean => {
  const next = text.trim();
  if (next === (m.text || '').trim()) return false;
  return !!next || (m.attachments || []).length > 0;
};

/** Under a thread in My threads: "3 replies · 2 new". */
export function threadNote(replies: number, unread: number): string {
  const r = `${replies} ${replies === 1 ? 'reply' : 'replies'}`;
  return unread > 0 ? `${r} · ${unread} new` : r;
}

/** "Remind me" choices from `now`: in 1 hour, in 3 hours, tomorrow at 9 AM (phone time). */
export function reminderChoices(now: Date): { label: string; at: Date }[] {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  return [
    { label: 'In 1 hour', at: new Date(now.getTime() + 60 * 60_000) },
    { label: 'In 3 hours', at: new Date(now.getTime() + 3 * 60 * 60_000) },
    { label: 'Tomorrow 9 AM', at: tomorrow },
  ];
}

/** "Pause notifications" choices from `now`: 1 hour, 8 hours, until 8 AM tomorrow (phone time). */
export function pauseChoices(now: Date): { label: string; until: Date }[] {
  return [
    { label: 'For 1 hour', until: new Date(now.getTime() + 60 * 60_000) },
    { label: 'For 8 hours', until: new Date(now.getTime() + 8 * 60 * 60_000) },
    { label: 'Until 8 AM tomorrow', until: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0, 0, 0) },
  ];
}

/** "Paused until 6:30 pm" / "Paused until tomorrow, 8:00 am". */
export function pausedLine(until: string, now: Date): string {
  const d = new Date(until);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  return `Paused until ${sameDay ? '' : 'tomorrow, '}${time}`;
}
