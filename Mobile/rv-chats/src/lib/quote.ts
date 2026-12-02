/**
 * Quote-reply and "Seen by", the pure parts (tests/quoteSeen.test.ts).
 * The server owns both: it snapshots the quote when the reply is saved, and
 * answers "Seen by" from each person's read position.
 */
import type { Message, Person, SeenBy } from '../api/types';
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

const names = (people: Person[]) => people.map((p) => p.name).join(', ');

/** The answer as a short readable note (title + body) for an alert. */
export function seenSummary(s: SeenBy, oneToOne: boolean): { title: string; body: string } {
  if (oneToOne) return { title: s.seen.length ? 'Seen' : 'Not seen yet', body: s.seen.length ? `${names(s.seen)} has read it.` : 'They have not opened it yet.' };
  const total = s.seen.length + s.notSeen.length;
  const title = s.seen.length === 0 ? 'Not seen yet' : s.seen.length === total ? 'Seen by everyone' : `Seen by ${s.seen.length} of ${total}`;
  const parts = [];
  if (s.seen.length) parts.push(`Seen: ${names(s.seen)}`);
  if (s.notSeen.length) parts.push(`Not yet: ${names(s.notSeen)}`);
  return { title, body: parts.join('\n\n') || 'Nobody else is in this chat.' };
}
