/**
 * @mentions in a task update: typing "@as" offers people; picking one writes
 * "@Asha " into the text and remembers her id. Only people whose "@Name" is
 * still in the text when it is sent are mentioned (deleting the name un-mentions).
 * Pure — tests/mentions.test.ts.
 */
export type Picked = { id: string; name: string };

/** The word being typed after an "@" at the end of the text, or null. */
export function mentionQuery(text: string): string | null {
  const m = /(?:^|\s)@([^\s@]{0,30})$/.exec(text);
  return m ? m[1] : null;
}

/** Replace the trailing "@que" with "@Full Name ". */
export function insertMention(text: string, name: string): string {
  return text.replace(/(^|\s)@([^\s@]{0,30})$/, `$1@${name} `);
}

/** Ids of picked people still named in the text (each once). */
export function mentionIds(text: string, picked: Picked[]): string[] {
  return [...new Set(picked.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id))];
}
