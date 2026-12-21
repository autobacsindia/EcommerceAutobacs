/**
 * A message that is only one, two or three emoji is drawn big, like WhatsApp.
 * Pure — tests/chatExtras.test.ts. Plain character ranges, not \p{…}: a phone's
 * JavaScript engine that lacks property escapes would refuse to load the file.
 */
const BASE = '[\\u{1F000}-\\u{1FAFF}\\u{2190}-\\u{21FF}\\u{2300}-\\u{27BF}\\u{2900}-\\u{297F}\\u{2B00}-\\u{2BFF}\\u{3030}\\u{303D}\\u{3297}\\u{3299}]';
const ONE = `(?:[\\u{1F1E6}-\\u{1F1FF}]{2}|[0-9#*]\\u{FE0F}?\\u{20E3}|${BASE}\\u{FE0F}?[\\u{1F3FB}-\\u{1F3FF}]?(?:\\u{200D}${BASE}\\u{FE0F}?[\\u{1F3FB}-\\u{1F3FF}]?)*)`;
const EACH = new RegExp(ONE, 'gu');
const ONLY = new RegExp(`^(?:${ONE}\\s*)+$`, 'u');

/** 1, 2 or 3 when the text is just that many emoji; otherwise 0 (draw it normally). */
export function bigEmoji(text: string): 0 | 1 | 2 | 3 {
  const t = text.trim();
  if (!t || t.length > 60 || !ONLY.test(t)) return 0;
  const n = t.match(EACH)?.length ?? 0;
  return n === 1 || n === 2 || n === 3 ? n : 0;
}

export const BIG_EMOJI_SIZE = { 1: 44, 2: 36, 3: 30 } as const;
