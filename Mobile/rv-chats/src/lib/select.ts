/** Choosing several messages at once. Pure — tests/chatExtras.test.ts. */
import type { Message } from '../api/types';
import { clock, dayLabel, isEditable, senderName } from './format';
import { copyableText, plainText } from './richText';

/** At most this many messages in one forward (each goes to up to five chats). */
export const MAX_PICKED = 10;

export const canPick = (m: Message): boolean => m.kind === 'user' && !m.deleted && !m.pending;
export const canForward = (m: Message): boolean => !m.deleted && !m.pending && (!!m.text || m.attachments.length > 0 || !!m.poll);

/** One message copies as its words; several as "[Mon, 3 Nov, 4:05 pm] Priya: …" lines, like WhatsApp. */
export function copyLines(messages: Message[]): string {
  const withText = messages.filter((m) => m.text);
  if (withText.length === 1) return copyableText(withText[0].text);
  return withText.map((m) => `[${dayLabel(m.createdAt)}, ${clock(m.createdAt)}] ${senderName(m)}: ${plainText(m.text)}`).join('\n');
}

/**
 * Tapping a sender's photo or name: open my one-to-one chat with them, unless
 * it is me (nothing) or they are no longer on the team (`people` is the live
 * chat list, which leaves out people who left) — then a short note.
 */
export function personTap(personId: string, meId: string, people: { id: string }[]): 'chat' | 'me' | 'left' {
  if (personId === meId) return 'me';
  return people.some((p) => p.id === personId) ? 'chat' : 'left';
}

/**
 * "Delete for everyone": every chosen message is mine and still inside its time
 * limit — or I run this group, and they are all people's messages.
 */
export const canDeleteAll = (messages: Message[], meId: string, runsGroup = false, now = Date.now()): boolean =>
  messages.length > 0 && messages.every((m) => (runsGroup && canPick(m)) || (m.sender?.id === meId && isEditable(m, now)));

/** The Forward screen's `msg` param: one id, or several joined by commas. */
export const forwardIds = (param: string | undefined): string[] => [...new Set((param ?? '').split(',').filter(Boolean))].slice(0, MAX_PICKED);

/** "Reply privately": the group message quoted at the top of the private chat's typing box. */
export function privateReplyText(m: Message, already = ''): string {
  const words = plainText(m.text) || (m.attachments.length ? '📎 File' : '');
  const quote = `> ${senderName(m)}: ${words.length > 300 ? `${words.slice(0, 299)}…` : words}\n`;
  return already.startsWith(quote) ? already : `${quote}${already}`;
}
