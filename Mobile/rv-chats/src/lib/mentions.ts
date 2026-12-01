/**
 * @mentions, the way the web composer does them (Front-end/web/src/components/chat/Composer.tsx):
 * the text says "@Full Name", and the message carries the person's id in
 * `mentions` — kept only if the name is still in the text when sent.
 * Pure — tests/mentions.test.ts.
 */
import type { Person } from '../api/types';

/** The half-typed "@foo" at the end of the text, or null. */
export function mentionQuery(text: string): string | null {
  const m = /(?:^|\s)@([\w ]{0,20})$/.exec(text);
  return m ? m[1] : null;
}

/** People matching what was typed after "@" (first name or any word), best first. */
export function mentionMatches(people: Person[], query: string, meId: string, limit = 6): Person[] {
  const q = query.trim().toLowerCase();
  return people
    .filter((p) => p.id !== meId)
    .filter((p) => !q || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q))
    .slice(0, limit);
}

/** Swap the half-typed "@foo" for "@Full Name ". */
export function insertMention(text: string, person: Pick<Person, 'name'>): string {
  return text.replace(/(^|\s)@([\w ]{0,20})$/, (_m, lead: string) => `${lead}@${person.name} `);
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
