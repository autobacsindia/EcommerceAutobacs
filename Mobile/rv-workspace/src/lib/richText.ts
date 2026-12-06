/**
 * RV web's formatted text boxes (RichTextBox) save HTML that always starts with
 * one of the editor's block tags; older values are plain text. The phone shows
 * either as plain text and NEVER renders HTML. Same rules as
 * Front-end/web/src/lib/richText.ts (isRichText, richTextToPlain). Pure, tested.
 */

const BLOCK_START = /^\s*<(p|h[1-6]|ul|ol|blockquote|pre)(\s[^>]*)?>/i;

export function isRichText(value: unknown): boolean {
  return typeof value === 'string' && BLOCK_START.test(value);
}

/** Formatted HTML → readable text (lists as "• " / "1. ", checklists as "[x]"); plain text as it is. */
export function richTextToPlain(value: string | null | undefined): string {
  const v = value ?? '';
  if (!isRichText(v)) return v.trim();
  const counters: number[] = [];
  const out = v
    .replace(/<li data-type="taskItem" data-checked="(true|false)">/g, (_m, c: string) => `\n${c === 'true' ? '[x]' : '[ ]'} `)
    .replace(/<label>.*?<\/label>/g, '')
    .replace(/<ol(?: start="(\d+)")?>|<\/ol>|<ul[^>]*>|<\/ul>|<li>/g, (m: string, start?: string) => {
      if (m.startsWith('<ol')) { counters.push(Number(start || 1)); return '\n'; }
      if (m === '</ol>') { counters.pop(); return '\n'; }
      if (m === '<li>') {
        if (counters.length) {
          const n = counters[counters.length - 1];
          counters[counters.length - 1] = n + 1;
          return `\n${n}. `;
        }
        return '\n• ';
      }
      return '\n';
    })
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<\/(p|h2|h3|blockquote|pre)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}
