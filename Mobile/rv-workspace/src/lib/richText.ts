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

// ── Lesson notes the phone can edit without losing anything ──────────────────
//
// RV web's lesson editor saves HTML (paragraphs, headings, lists, bold, links,
// checklists…). The phone has a plain text box, so it edits only notes it can
// turn into lines AND back into exactly the same HTML:
//
//   a paragraph        one line            <p>…</p>      (an empty line is <p></p>)
//   a heading          "## …" / "### …"    <h2> / <h3>
//   a bullet list      "• …"  (or "- …")   <ul><li><p>…</p></li></ul>
//   a numbered list    "1. …"              <ol><li><p>…</p></li></ol>
//
// Anything else (bold, italic, a link, a checklist, a quote, a line break
// inside a paragraph, a list inside a list) is NOT editable here: `editable` is
// false and the phone leaves those notes untouched — they are edited on RV web.
// The test is the round trip itself: lines → HTML must give back the saved HTML.

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const BULLET = /^(?:•|-|\*)\s+(.*)$/;
const NUMBERED = /^(\d{1,4})\.\s+(.*)$/;

/** The phone's lines → the HTML RV web's editor would have saved for the same notes. '' when there is nothing. */
export function linesToRich(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  let out = '';
  let open: '' | 'ul' | 'ol' = '';
  const close = () => { if (open) { out += `</${open}>`; open = ''; } };
  for (const line of lines) {
    const b = BULLET.exec(line);
    const n = b ? null : NUMBERED.exec(line);
    if (b) {
      if (open !== 'ul') { close(); out += '<ul>'; open = 'ul'; }
      out += `<li><p>${esc(b[1])}</p></li>`;
    } else if (n) {
      if (open !== 'ol') { close(); out += Number(n[1]) === 1 ? '<ol>' : `<ol start="${Number(n[1])}">`; open = 'ol'; }
      out += `<li><p>${esc(n[2])}</p></li>`;
    } else {
      close();
      const h = /^(#{2,3})\s+(.*)$/.exec(line);
      if (h) out += `<h${h[1].length}>${esc(h[2])}</h${h[1].length}>`;
      else out += `<p>${esc(line)}</p>`;
    }
  }
  close();
  return out;
}

const TEXT = '([^<]*)';
const ITEM = `<li><p>${TEXT}</p></li>`;
const BLOCK = new RegExp(`^(?:<p>${TEXT}</p>|<h2>${TEXT}</h2>|<h3>${TEXT}</h3>|<ul>((?:<li><p>[^<]*</p></li>)+)</ul>|<ol(?: start="(\\d{1,4})")?>((?:<li><p>[^<]*</p></li>)+)</ol>)`);

function richToLines(html: string): string | null {
  const lines: string[] = [];
  let rest = html;
  while (rest) {
    const m = BLOCK.exec(rest);
    if (!m) return null;
    const [whole, para, h2, h3, ul, start, ol] = m;
    if (ul !== undefined) for (const li of ul.matchAll(new RegExp(ITEM, 'g'))) lines.push(`• ${unesc(li[1])}`);
    else if (ol !== undefined) {
      let n = Number(start || 1);
      for (const li of ol.matchAll(new RegExp(ITEM, 'g'))) { lines.push(`${n}. ${unesc(li[1])}`); n += 1; }
    } else if (h2 !== undefined) lines.push(`## ${unesc(h2)}`);
    else if (h3 !== undefined) lines.push(`### ${unesc(h3)}`);
    else lines.push(unesc(para ?? ''));
    rest = rest.slice(whole.length);
  }
  return lines.join('\n');
}

export type EditableNotes = {
  /** What goes in the phone's text box ('' when the notes cannot be edited here). */
  text: string;
  /** False: these notes have formatting the phone would lose — they stay as they are and are edited on RV web. */
  editable: boolean;
};

/** Saved lesson notes → the phone's text box, only when saving them back would change nothing. */
export function notesForEditing(body: string | null | undefined): EditableNotes {
  const saved = body ?? '';
  // Older notes are plain text: nothing to lose.
  if (!isRichText(saved)) return { text: saved, editable: true };
  const text = richToLines(saved.trim());
  if (text === null || linesToRich(text) !== saved.trim()) return { text: '', editable: false };
  return { text, editable: true };
}

/** What to save after an edit: formatted text stays formatted, plain text stays plain. */
export const textForSaving = (saved: string | null | undefined, edited: string): string =>
  (isRichText(saved ?? '') ? linesToRich(edited) : edited.trim());
