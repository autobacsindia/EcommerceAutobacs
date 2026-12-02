/**
 * Team Chat message formatting, checked on the server.
 *
 * Messages are stored as plain text with formatting markers (`*bold*`,
 * `__underline__`, `> quote`, `[words](https://…)`, `{c:red}…{/c}`,
 * `{h:yellow}…{/h}` …) — never HTML. Every client draws them as native
 * elements (web: components/chat/chatFormat.tsx, RV Chats:
 * src/lib/richText.ts), so typed `<script>` is only ever shown as characters.
 *
 * `utils/richText.js` (cleanRichTextWithin) is for fields that ARE stored as
 * HTML (product descriptions, blog posts); it does not apply here — running
 * an HTML sanitiser over plain text would turn "a < b" into "a &lt; b".
 *
 * What this does, so every client (including older app builds and future
 * ones) gets text that is safe to draw:
 *   - named links keep only web and mail addresses — `[x](javascript:…)`
 *     becomes just `x`, so no client can ever be tricked into linking it;
 *   - colours/highlights keep only the shared palette — an unknown name
 *     drops its markers and keeps the words, so no value reaches a style;
 *   - direction-override characters (U+202A–U+202E, U+2066–U+2069), which can
 *     make text read differently from what it is, are removed.
 */

/** Keep in step with TEXT_COLOURS / HIGHLIGHTS in the web chatFormat.tsx and RV Chats richText.ts. */
export const TEXT_COLOURS = Object.freeze(['red', 'orange', 'green', 'blue', 'purple', 'gray']);
export const HIGHLIGHTS = Object.freeze(['yellow', 'green', 'blue', 'pink']);

const DIRECTION_OVERRIDES = /[‪-‮⁦-⁩]/g;
const SAFE_LINK = /^(?:https?:\/\/|mailto:)[^\s()<>]+$/i;
// The address may hold one level of brackets ("javascript:alert(1)"), so it is
// matched whole rather than cut at its first ")".
const NAMED_LINK = /\[([^\]\n]{1,200})\]\(((?:[^()\s]|\([^()\s]*\)){0,2048})\)/g;
const PAINT = /\{([ch]):([^{}\n]{0,40})\}([^\n]*?)\{\/\1\}/g;

export function cleanMessageMarkup(text) {
  if (typeof text !== 'string' || !text) return '';
  return text
    .replace(DIRECTION_OVERRIDES, '')
    .replace(NAMED_LINK, (whole, words, url) => (SAFE_LINK.test(url.trim()) ? whole : words))
    .replace(PAINT, (whole, kind, name, words) => {
      const palette = kind === 'c' ? TEXT_COLOURS : HIGHLIGHTS;
      return palette.includes(name) ? whole : words;
    });
}

/**
 * The words without their markers — for places that cannot draw formatting:
 * phone notifications and mention emails ("{c:red}*late*{/c}" → "late").
 */
export function plainMessageText(text) {
  if (typeof text !== 'string' || !text) return '';
  return cleanMessageMarkup(text)
    .replace(/```\n?/g, '')
    .replace(/^> ?/gm, '')
    .replace(NAMED_LINK, '$1')
    .replace(/\{[ch]:[a-z]{1,20}\}([^\n]*?)\{\/[ch]\}/g, '$1')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w_])__(?=\S)([^_\n]*?\S)__(?![\w_])/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1$2')
    .replace(/(^|[^\w~])~(?=\S)([^~\n]*?\S)~(?![\w~])/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1');
}
