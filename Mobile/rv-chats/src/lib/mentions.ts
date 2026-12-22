/**
 * @mentions, the way the web composer does them (Front-end/web/src/components/chat/Composer.tsx):
 * the text says "@Full Name", and the message carries the person's id in
 * `mentions` — kept only if the name is still in the text when sent.
 * Pure — tests/mentions.test.ts.
 */
import type { Message, Person } from '../api/types';

/** "@" at the start or after a space, then up to 20 letters/digits/spaces, ending at the caret. */
const TAIL = /(^|\s)@([\w ]{0,20})$/;
const clamp = (text: string, caret: number) => Math.max(0, Math.min(caret, text.length));

/** The half-typed "@foo" that ends at the caret (the end of the text by default), or null. */
export function mentionQuery(text: string, caret: number = text.length): string | null {
  const m = TAIL.exec(text.slice(0, clamp(text, caret)));
  return m ? m[2] : null;
}

/** People matching what was typed after "@" (first name or any word), best first. */
export function mentionMatches(people: Person[], query: string, meId: string, limit = 6): Person[] {
  const q = query.trim().toLowerCase();
  return people
    .filter((p) => p.id !== meId)
    .filter((p) => !q || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q))
    .slice(0, limit);
}

/**
 * Swap the half-typed "@foo" AT THE CARET for "@Full Name " and say where the
 * caret goes. Words after the caret are kept (the old version replaced at the
 * end of the whole message, so a mid-sentence pick did nothing or ate the
 * rest of the line). Returns the text unchanged when the caret is not in a mention.
 */
export function insertMention(
  text: string,
  person: Pick<Person, 'name'>,
  caret: number = text.length,
): { text: string; caret: number } {
  const at = clamp(text, caret);
  const m = TAIL.exec(text.slice(0, at));
  if (!m) return { text, caret: at };
  const start = m.index + m[1].length;
  const after = text.slice(at);
  const spaced = /^\s/.test(after);
  const piece = `@${person.name}${spaced ? '' : ' '}`;
  return { text: `${text.slice(0, start)}${piece}${after}`, caret: start + piece.length + (spaced ? 1 : 0) };
}

/** Ids of chosen people whose "@Name" survived later editing. */
export function mentionIds(text: string, chosen: Pick<Person, 'id' | 'name'>[]): string[] {
  return [...new Set(chosen.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id))];
}

/** Split text into plain and "@Name" parts for highlighting. */
export function splitMentions(text: string, names: string[]): { text: string; mention: boolean }[] {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!sorted.length) return [{ text, mention: false }];
  const esc = sorted.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`@(?:${esc.join('|')}|all)\\b`, 'g');
  const out: { text: string; mention: boolean }[] = [];
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), mention: false });
    out.push({ text: m[0], mention: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), mention: false });
  return out;
}

/** Does this message address me: by name, through my team, or @all? The server counts the same three. */
export function mentionsMe(m: Pick<Message, 'mentions' | 'mentionTeams' | 'mentionAll'>, meId: string, myTeam: string | null | undefined): boolean {
  // `mentionTeams` is absent from an older server.
  return m.mentionAll || m.mentions.includes(meId) || (!!myTeam && !!m.mentionTeams?.includes(myTeam));
}

/**
 * Messages that name me (my team, or everyone) and were unread when the chat opened,
 * oldest first, without the ones already on screen since — the "@" button (WhatsApp).
 */
export function mentionsAhead(
  messages: Message[],
  meId: string,
  myTeam: string | null | undefined,
  unreadAfterSeq: number | null,
  seen: ReadonlySet<string>,
): Message[] {
  if (unreadAfterSeq === null) return [];
  return messages
    .filter((m) => m.seq > unreadAfterSeq && !seen.has(m.id) && !m.pending && !m.deleted && m.sender?.id !== meId && mentionsMe(m, meId, myTeam))
    .sort((a, b) => a.seq - b.seq);
}
