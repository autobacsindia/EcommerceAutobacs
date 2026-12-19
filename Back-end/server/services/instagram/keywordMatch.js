/**
 * Keyword matching for the Instagram comment auto-DM. Pure functions.
 *
 * Case-, accent-width- and punctuation-insensitive: "PRICE!!", "price?", "Price 🔥"
 * and "  price  " all read as "price". Letters and digits of any script are kept
 * (a Malayalam or Hindi keyword works); everything else becomes a space.
 *
 *   exact     the whole comment is the keyword: "price" matches "Price!" but not
 *             "price please".
 *   contains  the keyword appears as whole word(s): "price" matches "what's the
 *             price?" but NOT "priceless". Multi-word keywords match as a phrase.
 */

/** Lowercase, NFKC, punctuation/emoji → space, spaces collapsed. */
export function normalizeText(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .toLowerCase()
    // Letters (\p{L}), combining marks (\p{M} — Indic vowel signs) and digits stay.
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * The keyword (as typed) this comment matches under `matchMode`, or null.
 * @param {string} comment
 * @param {{ keywords: string[], normalizedKeywords?: string[], matchMode: 'exact'|'contains' }} rule
 */
export function matchedKeyword(comment, rule) {
  const text = normalizeText(comment);
  if (!text) return null;
  const typed = Array.isArray(rule?.keywords) ? rule.keywords : [];
  const norm = Array.isArray(rule?.normalizedKeywords) && rule.normalizedKeywords.length === typed.length
    ? rule.normalizedKeywords
    : typed.map(normalizeText);
  const padded = ` ${text} `;
  for (let i = 0; i < norm.length; i += 1) {
    const kw = norm[i];
    if (!kw) continue;
    if (rule.matchMode === 'exact' ? text === kw : padded.includes(` ${kw} `)) return typed[i];
  }
  return null;
}

/** Does this rule apply to this post/reel? Empty mediaIds = every post. */
export const ruleCoversMedia = (rule, mediaId) =>
  !rule?.mediaIds?.length || (!!mediaId && rule.mediaIds.includes(String(mediaId)));

/**
 * The first active rule (oldest first) that covers the post and whose keyword the
 * comment carries. One comment → at most one DM, whatever else it matches.
 * @returns {{ rule: object, keyword: string } | null}
 */
export function pickRule(rules, { text, mediaId }) {
  for (const rule of rules || []) {
    if (!rule?.active || !ruleCoversMedia(rule, mediaId)) continue;
    const keyword = matchedKeyword(text, rule);
    if (keyword) return { rule, keyword };
  }
  return null;
}
