/** Choosing several messages at once. Pure — tests/chatExtras.test.ts. */
import type { Message } from '../api/types';
import { clock, dayLabel, isEditable, senderName } from './format';
import { plainText } from './richText';

/** At most this many messages in one forward (each goes to up to five chats). */
export const MAX_PICKED = 10;

export const canPick = (m: Message): boolean => m.kind === 'user' && !m.deleted && !m.pending;
export const canForward = (m: Message): boolean => !m.deleted && !m.pending && (!!m.text || m.attachments.length > 0 || !!m.poll);

/** One message copies as its words; several as "[Mon, 3 Nov, 4:05 pm] Priya: …" lines, like WhatsApp. */
export function copyLines(messages: Message[]): string {
  const withText = messages.filter((m) => m.text);
  if (withText.length === 1) return withText[0].text;
  return withText.map((m) => `[${dayLabel(m.createdAt)}, ${clock(m.createdAt)}] ${senderName(m)}: ${plainText(m.text)}`).join('\n');
}

/** Delete is offered only when every chosen message is mine and still inside its time limit. */
export const canDeleteAll = (messages: Message[], meId: string, now = Date.now()): boolean =>
  messages.length > 0 && messages.every((m) => m.sender?.id === meId && isEditable(m, now));

/** The Forward screen's `msg` param: one id, or several joined by commas. */
export const forwardIds = (param: string | undefined): string[] => [...new Set((param ?? '').split(',').filter(Boolean))].slice(0, MAX_PICKED);

/** "Reply privately": the group message quoted at the top of the private chat's typing box. */
export function privateReplyText(m: Message, already = ''): string {
  const words = plainText(m.text) || (m.attachments.length ? '📎 File' : '');
  const quote = `> ${senderName(m)}: ${words.length > 300 ? `${words.slice(0, 299)}…` : words}\n`;
  return already.startsWith(quote) ? already : `${quote}${already}`;
}
