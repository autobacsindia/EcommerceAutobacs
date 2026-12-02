/**
 * The half-typed "@name" the caret is sitting in, and swapping it for the
 * chosen name — always at the caret, never "at the end of the message".
 *
 * Why this exists: the picker used to read the text up to the caret but
 * replace a "@…" anchored at the END of the whole message. With the mention
 * typed mid-sentence ("please @Am check this.") clicking a name did nothing,
 * and without punctuation after it ("please @Am check this") it deleted every
 * word after the caret. Pure, so the rules are tested without a browser.
 */

/** "@" at the start or after whitespace, then up to 20 letters/digits/spaces, ending at the caret. */
const TAIL = /(^|\s)@([\w ]{0,20})$/;

/** What was typed after "@" up to the caret, or null when the caret is not in a mention. */
export function mentionQueryAt(text: string, caret: number = text.length): string | null {
  const m = TAIL.exec(text.slice(0, Math.max(0, Math.min(caret, text.length))));
  return m ? m[2] : null;
}

/**
 * Replace the "@…" that ends at the caret with "@label " and say where the
 * caret goes (straight after the name and its space). Words after the caret
 * are kept. Null when the caret is not in a mention (nothing to replace).
 */
export function replaceMentionAt(text: string, caret: number, label: string): { text: string; caret: number } | null {
  const at = Math.max(0, Math.min(caret, text.length));
  const m = TAIL.exec(text.slice(0, at));
  if (!m) return null;
  const start = m.index + m[1].length;
  const after = text.slice(at);
  // One space after the name: reuse the one already there rather than doubling it.
  const spaced = /^\s/.test(after);
  const piece = `@${label}${spaced ? '' : ' '}`;
  return { text: `${text.slice(0, start)}${piece}${after}`, caret: start + piece.length + (spaced ? 1 : 0) };
}

/** Move a highlighted row by `step` through `count` rows, wrapping at both ends. */
export function moveActive(index: number, step: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + step) % count) + count) % count;
}
