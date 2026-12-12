/**
 * Product descriptions arrive as the website's HTML. The app shows plain text,
 * so turn it into readable paragraphs: block ends (</p>, </h2>, <br>, </li> …)
 * become line breaks, list items get a bullet, entities are decoded.
 *
 * The old `.replace(/<[^>]*>/g, '')` simply deleted the tags, which glued every
 * heading onto the next sentence ("Nitro Gas TechnologyGas-charged shocks…").
 *
 * Pure, so `npm test` checks it.
 */
const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', times: '×', rupee: '₹', deg: '°',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  const text = String(html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|ul|ol|tr|blockquote|section|table)>/gi, '\n')
    .replace(/<(p|div|h[1-6]|ul|ol|tr|blockquote|section|table)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(text)
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type AboutBlock = { kind: 'heading' | 'para' | 'bullet'; text: string };

/**
 * Splits description text into blocks for display. A short line with no
 * closing punctuation that is followed by more text reads as a sub-heading
 * ("Heavy-Duty Tubular Construction"), so it is shown bold rather than run
 * into the paragraph wall the website HTML flattens to.
 */
export function aboutBlocks(text: string): AboutBlock[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.map((line, i) => {
    if (line.startsWith('• ')) return { kind: 'bullet', text: line.slice(2).trim() };
    const isLast = i === lines.length - 1;
    const heading = !isLast && line.length <= 60 && !/[.!?:;,]$/.test(line) && line.split(' ').length <= 9;
    return { kind: heading ? 'heading' : 'para', text: line };
  });
}
