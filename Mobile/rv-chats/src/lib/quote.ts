/**
 * Quote-reply and "Message info", the pure parts (tests/quoteSeen.test.ts).
 * The server owns both: it snapshots the quote when the reply is saved, and
 * answers "Seen by" from each person's read position.
 */
import type { Message } from '../api/types';
import { senderName } from './format';
import { plainText } from './richText';

const PREVIEW_MAX = 140;

/** What the reply shows of the quoted message until the server's copy arrives. */
export function quoteOf(m: Message): NonNullable<Message['quote']> {
  const words = plainText(m.text);
  const preview = words.length > PREVIEW_MAX ? `${words.slice(0, PREVIEW_MAX - 1)}…` : words || (m.attachments.length ? 'Photo or file' : '');
  return { id: m.id, seq: m.seq, by: senderName(m), preview, deleted: false };
}

/** "Seen by" is offered on my own sent, top-level messages only. */
export const canAskSeen = (m: Message, meId: string) =>
  m.sender?.id === meId && m.kind === 'user' && !m.pending && !m.deleted && !m.threadRoot;
