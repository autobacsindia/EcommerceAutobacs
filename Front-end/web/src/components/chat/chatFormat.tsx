import type { ReactNode } from 'react';

/**
 * Message formatting, Google Chat style — written as plain characters, drawn
 * as React elements:
 *
 *   *bold*   _italic_   __underline__   ~strike~   `code`   ```code block```
 *   - item  /  * item     → bulleted list
 *   1. item               → numbered list
 *   > words               → quote
 *   [words](https://…)    → a link with its own words
 *   {c:red}words{/c}      → coloured text   (TEXT_COLOURS only)
 *   {h:yellow}words{/h}   → highlighted text (HIGHLIGHTS only)
 *
 * The same markers are drawn by RV Chats (Mobile/rv-chats/src/lib/richText.ts)
 * and checked by the server (Back-end/server/utils/chatMarkup.js), which keeps
 * only http(s)/mailto links and the colours below.
 *
 * plus links and @mentions as before. Nothing here ever turns message text
 * into HTML: every piece becomes a React child, so `<script>` typed by a
 * colleague is shown as those characters and can never run.
 *
 * No regex lookbehind (older iPhone Safari throws on it at load, which would
 * take the whole chat down): "what comes before" is checked by hand.
 */

type Inline = 'code' | 'named' | 'link' | 'mention' | 'colour' | 'highlight' | 'bold' | 'underline' | 'italic' | 'strike';

/** The fixed palette — a colour name outside it is left as typed. Class names are literal so Tailwind keeps them. */
export const TEXT_COLOURS = {
  red: 'text-red-600',
  orange: 'text-orange-600',
  green: 'text-green-700',
  blue: 'text-blue-700',
  purple: 'text-purple-700',
  gray: 'text-gray-500',
} as const;
export const HIGHLIGHTS = {
  yellow: 'bg-yellow-200 text-gray-900',
  green: 'bg-green-200 text-gray-900',
  blue: 'bg-sky-200 text-gray-900',
  pink: 'bg-pink-200 text-gray-900',
} as const;
export type TextColour = keyof typeof TEXT_COLOURS;
export type Highlight = keyof typeof HIGHLIGHTS;
const names = (o: object) => Object.keys(o).join('|');
interface Rule {
  kind: Inline;
  re: RegExp;
  /** The character before the match must not be one of these. */
  notAfter?: RegExp;
}

const MARK_RULES: Rule[] = [
  { kind: 'code', re: /`([^`\n]+)`/g },
  // [words](url) — only web and mail links; anything else stays as typed.
  { kind: 'named', re: /\[([^\]\n]{1,200})\]\(((?:https?:\/\/|mailto:)[^\s()<>]+)\)/g },
  { kind: 'link', re: /https?:\/\/[^\s<>"']+/g },
  // mention: built per message (names differ)
  { kind: 'colour', re: new RegExp(`\\{c:(${names(TEXT_COLOURS)})\\}([^\\n]*?)\\{\\/c\\}`, 'g') },
  { kind: 'highlight', re: new RegExp(`\\{h:(${names(HIGHLIGHTS)})\\}([^\\n]*?)\\{\\/h\\}`, 'g') },
  { kind: 'bold', re: /\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, notAfter: /[\w*]/ },
  // Before italic: "__x__" is underline, not an empty italic.
  { kind: 'underline', re: /__(?=\S)([^_\n]*?\S)__(?![\w_])/g, notAfter: /[\w_]/ },
  { kind: 'italic', re: /_(?=\S)([^_\n]*?\S)_(?![\w_])/g, notAfter: /[\w_]/ },
  { kind: 'strike', re: /~(?=\S)([^~\n]*?\S)~(?![\w~])/g, notAfter: /[\w~]/ },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function rulesFor(mentionNames: string[]): Rule[] {
  const names = mentionNames.filter(Boolean).map(escapeRe);
  if (!names.length) return MARK_RULES;
  // (?!\w): "@all" must not light up the start of "@allison".
  const mention: Rule = { kind: 'mention', re: new RegExp(`@(?:${names.join('|')})(?!\\w)`, 'g') };
  return [...MARK_RULES.slice(0, 3), mention, ...MARK_RULES.slice(3)];
}

/** The earliest match of any rule at or after `from` (ties go to the earlier rule). */
function nextMatch(text: string, from: number, rules: Rule[]) {
  let best: { rule: Rule; m: RegExpExecArray } | null = null;
  for (const rule of rules) {
    rule.re.lastIndex = from;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text))) {
      const prev = m.index > 0 ? text[m.index - 1] : '';
      if (!rule.notAfter || !prev || !rule.notAfter.test(prev)) break;
      rule.re.lastIndex = m.index + 1;
    }
    if (m && (!best || m.index < best.m.index)) best = { rule, m };
  }
  return best;
}

interface Ctx {
  rules: Rule[];
  meName: string;
}

function inline(text: string, ctx: Ctx, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  let k = 0;
  while (at < text.length) {
    const hit = nextMatch(text, at, ctx.rules);
    if (!hit) break;
    const { rule, m } = hit;
    if (m.index > at) out.push(text.slice(at, m.index));
    const key = `${keyBase}-${k++}`;
    const whole = m[0];
    switch (rule.kind) {
      case 'code':
        out.push(<code key={key} className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[13px] text-rose-700">{m[1]}</code>);
        break;
      case 'named':
        out.push(
          <a key={key} href={m[2]} target="_blank" rel="noopener noreferrer" className="text-link underline" title={m[2]}>{inline(m[1], ctx, key)}</a>,
        );
        break;
      case 'colour':
        out.push(<span key={key} className={TEXT_COLOURS[m[1] as TextColour]}>{inline(m[2], ctx, key)}</span>);
        break;
      case 'highlight':
        out.push(<mark key={key} className={`rounded px-0.5 ${HIGHLIGHTS[m[1] as Highlight]}`}>{inline(m[2], ctx, key)}</mark>);
        break;
      case 'underline':
        out.push(<u key={key}>{inline(m[1], ctx, key)}</u>);
        break;
      case 'link': {
        // Sentence punctuation after a link is not part of it.
        const url = whole.replace(/[),.;:!?\]]+$/, '');
        out.push(
          <a key={key} href={url} target="_blank" rel="noopener noreferrer" className="break-all text-link underline">{url}</a>,
        );
        if (url.length < whole.length) out.push(whole.slice(url.length));
        break;
      }
      case 'mention': {
        const isMe = whole.slice(1) === ctx.meName || whole === '@all';
        out.push(
          <span key={key} className={`rounded px-1 font-semibold ${isMe ? 'bg-amber-200 text-amber-900' : 'bg-blue-100 text-blue-900'}`}>
            {whole}
          </span>,
        );
        break;
      }
      case 'bold':
        out.push(<strong key={key} className="font-semibold">{inline(m[1], ctx, key)}</strong>);
        break;
      case 'italic':
        out.push(<em key={key}>{inline(m[1], ctx, key)}</em>);
        break;
      case 'strike':
        out.push(<s key={key}>{inline(m[1], ctx, key)}</s>);
        break;
    }
    at = m.index + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^>(?: (.*))?$/;
const special = (row: string) => BULLET.test(row) || NUMBERED.test(row) || QUOTE.test(row);

function lines(text: string, ctx: Ctx, keyBase: string): ReactNode[] {
  const rows = text.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < rows.length) {
    const key = `${keyBase}-${k++}`;
    if (QUOTE.test(rows[i])) {
      const said: string[] = [];
      while (i < rows.length && QUOTE.test(rows[i])) said.push(QUOTE.exec(rows[i])![1] ?? ''), i += 1;
      out.push(
        <blockquote key={key} className="my-1 border-l-4 border-gray-300 pl-3 text-gray-700">
          <span className="block whitespace-pre-wrap">{inline(said.join('\n'), ctx, key)}</span>
        </blockquote>,
      );
      continue;
    }
    if (BULLET.test(rows[i])) {
      const items: string[] = [];
      while (i < rows.length && BULLET.test(rows[i])) items.push(BULLET.exec(rows[i])![1]), i += 1;
      out.push(
        <ul key={key} className="my-1 list-disc space-y-0.5 pl-5">
          {items.map((item, j) => <li key={j}>{inline(item, ctx, `${key}-${j}`)}</li>)}
        </ul>,
      );
      continue;
    }
    if (NUMBERED.test(rows[i])) {
      // Each item keeps the number that was typed: a heading "6." after some text
      // is still 6, not a new list starting at 1.
      const items: { n: number; words: string }[] = [];
      for (let hit = NUMBERED.exec(rows[i]); hit; hit = i < rows.length ? NUMBERED.exec(rows[i]) : null) {
        items.push({ n: Number(hit[1]), words: hit[2] });
        i += 1;
      }
      out.push(
        <ol key={key} className={`my-1 list-decimal space-y-0.5 ${items.some((x) => x.n > 99) ? 'pl-9' : items.some((x) => x.n > 9) ? 'pl-7' : 'pl-5'}`}>
          {items.map((item, j) => <li key={j} value={item.n}>{inline(item.words, ctx, `${key}-${j}`)}</li>)}
        </ol>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < rows.length && !special(rows[i])) para.push(rows[i]), i += 1;
    out.push(<span key={key} className="block whitespace-pre-wrap">{inline(para.join('\n'), ctx, key)}</span>);
  }
  return out;
}

/** A whole message: code blocks first (nothing is formatted inside them), then lines. */
export function formatMessage(text: string, { mentionNames = [], meName = '' }: { mentionNames?: string[]; meName?: string } = {}): ReactNode[] {
  const ctx: Ctx = { rules: rulesFor(mentionNames), meName };
  const out: ReactNode[] = [];
  const fence = /```\n?([\s\S]*?)```/g;
  let at = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = fence.exec(text))) {
    if (m.index > at) out.push(...lines(text.slice(at, m.index).replace(/\n$/, ''), ctx, `t${k}`));
    out.push(
      <pre key={`pre${k}`} className="my-1 overflow-x-auto whitespace-pre rounded-lg bg-gray-100 px-3 py-2 font-mono text-[13px] text-gray-800">
        <code>{m[1].replace(/\n$/, '')}</code>
      </pre>,
    );
    k += 1;
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(...lines(text.slice(at).replace(/^\n/, ''), ctx, `t${k}`));
  return out;
}

/**
 * A message as one plain line, markers removed — for previews such as the Home
 * list ("*urgent* ship today" → "urgent ship today"). Text only, never HTML.
 */
export function plainLine(text: string): string {
  let out = text.replace(/```/g, ' ').replace(/^> ?/gm, '');
  for (const r of MARK_RULES) {
    if (r.kind === 'link') continue;
    // Colours keep their words (group 2); a named link keeps its words (group 1).
    out = out.replace(new RegExp(r.re.source, 'g'), (_m, a: string, b: string) => (r.kind === 'colour' || r.kind === 'highlight' ? b : a));
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * A message as plain text for the clipboard ("Copy"): markers removed, line
 * breaks, list dashes and numbers kept. A named link keeps its address
 * ("[site](https://x)" → "site (https://x)") so pasting it elsewhere still works.
 */
export function plainText(text: string): string {
  let out = text.replace(/```\n?/g, '').replace(/^> ?/gm, '');
  for (const r of MARK_RULES) {
    if (r.kind === 'link') continue;
    out = out.replace(new RegExp(r.re.source, 'g'), (_m, a: string, b: string) => {
      if (r.kind === 'colour' || r.kind === 'highlight') return b;
      if (r.kind === 'named') return a === b ? a : `${a} (${b})`;
      return a;
    });
  }
  return out.replace(/[ \t]+$/gm, '').trim();
}

/** Does this text use any formatting (so a preview is worth showing)? */
export function hasFormatting(text: string): boolean {
  if (/```|^> |^\s*[-*•]\s|^\s*\d{1,3}[.)]\s/m.test(text)) return true;
  return MARK_RULES.some((r) => r.kind !== 'link' && new RegExp(r.re.source).test(text));
}
