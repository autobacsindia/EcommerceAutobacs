/**
 * Message formatting, the same markers the website's Team Chat uses
 * (Front-end/web/src/components/chat/chatFormat.tsx), parsed into a small
 * tree the app draws with native <Text> styles. Pure — tests/richText.test.ts.
 *
 *   *bold*  _italic_  __underline__  ~strike~  `code`  ```code block```
 *   - item / 1. item (lists)   > quote   [words](https://…)
 *   {c:red}coloured{/c}   {h:yellow}highlighted{/h}   @mentions   bare links
 *
 * Text is never treated as HTML; a colour outside the palette, or a link that
 * is not http(s)/mailto, is left exactly as typed. Email addresses and Indian
 * mobile numbers become tappable (tel: / mailto:), like WhatsApp.
 */

export const TEXT_COLOURS = { red: '#d93025', orange: '#c2410c', green: '#188038', blue: '#1a56db', purple: '#7e22ce', gray: '#5f6368' } as const;
/** The same colours lifted for dark bubbles (the light ones are near-unreadable there). */
export const TEXT_COLOURS_DARK: Record<keyof typeof TEXT_COLOURS, string> = { red: '#ff8a80', orange: '#fdba74', green: '#6ee7a0', blue: '#93b4ff', purple: '#d8b4fe', gray: '#b8bec2' };
export const textColour = (c: keyof typeof TEXT_COLOURS, scheme: 'light' | 'dark'): string => (scheme === 'dark' ? TEXT_COLOURS_DARK[c] : TEXT_COLOURS[c]);
export const HIGHLIGHTS = { yellow: '#fef08a', green: '#bbf7d0', blue: '#bae6fd', pink: '#fbcfe8' } as const;
export type TextColour = keyof typeof TEXT_COLOURS;
export type Highlight = keyof typeof HIGHLIGHTS;

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'mention'; v: string }
  | { t: 'link'; url: string; children: Inline[] }
  | { t: 'bold' | 'italic' | 'underline' | 'strike'; children: Inline[] }
  | { t: 'colour'; colour: TextColour; children: Inline[] }
  | { t: 'highlight'; colour: Highlight; children: Inline[] };

export type Block =
  | { t: 'para'; children: Inline[] }
  | { t: 'quote'; children: Inline[] }
  /** `numbers`: a numbered list keeps the numbers that were typed. */
  | { t: 'list'; ordered: boolean; items: Inline[][]; numbers?: number[] }
  | { t: 'codeblock'; v: string };

type Kind = 'code' | 'named' | 'link' | 'email' | 'phone' | 'mention' | 'colour' | 'highlight' | 'bold' | 'underline' | 'italic' | 'strike';
type Rule = { kind: Kind; re: RegExp; notAfter?: RegExp };

const keys = (o: object) => Object.keys(o).join('|');
const RULES: Rule[] = [
  { kind: 'code', re: /`([^`\n]+)`/g },
  { kind: 'named', re: /\[([^\]\n]{1,200})\]\(((?:https?:\/\/|mailto:)[^\s()<>]+)\)/g },
  { kind: 'link', re: /https?:\/\/[^\s<>"']+/g },
  { kind: 'colour', re: new RegExp(`\\{c:(${keys(TEXT_COLOURS)})\\}([^\\n]*?)\\{\\/c\\}`, 'g') },
  { kind: 'highlight', re: new RegExp(`\\{h:(${keys(HIGHLIGHTS)})\\}([^\\n]*?)\\{\\/h\\}`, 'g') },
  { kind: 'bold', re: /\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, notAfter: /[\w*]/ },
  { kind: 'underline', re: /__(?=\S)([^_\n]*?\S)__(?![\w_])/g, notAfter: /[\w_]/ },
  { kind: 'italic', re: /_(?=\S)([^_\n]*?\S)_(?![\w_])/g, notAfter: /[\w_]/ },
  { kind: 'strike', re: /~(?=\S)([^~\n]*?\S)~(?![\w~])/g, notAfter: /[\w~]/ },
];

/** Tappable without any marker (kept out of RULES: plainText must leave them as they are). */
const CONTACTS: Rule[] = [
  { kind: 'email', re: /[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, notAfter: /[\w.+-]/ },
  // A mobile number: 98765 43210, 09876543210, +91 98765-43210. Not part of a longer number or code.
  { kind: 'phone', re: /(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?![\w-]|\.\d)/g, notAfter: /[\w+#./-]/ },
];
/** What to dial: digits with the country code (WhatsApp needs it too). */
export const phoneDigits = (typed: string): string => `91${typed.replace(/\D/g, '').slice(-10)}`;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function rulesFor(names: string[]): Rule[] {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length).map(escapeRe);
  // Only names the caller gives: "@all" is one of them only when the message really addressed everyone.
  const mention: Rule[] = sorted.length ? [{ kind: 'mention', re: new RegExp(`@(?:${sorted.join('|')})(?!\\w)`, 'g') }] : [];
  return [...RULES.slice(0, 3), ...CONTACTS, ...mention, ...RULES.slice(3)];
}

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

function inline(text: string, rules: Rule[]): Inline[] {
  const out: Inline[] = [];
  const push = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === 'text') last.v += v;
    else out.push({ t: 'text', v });
  };
  let at = 0;
  while (at < text.length) {
    const hit = nextMatch(text, at, rules);
    if (!hit) break;
    const { rule, m } = hit;
    push(text.slice(at, m.index));
    const whole = m[0];
    switch (rule.kind) {
      case 'code': out.push({ t: 'code', v: m[1] }); break;
      case 'named': out.push({ t: 'link', url: m[2], children: inline(m[1], rules) }); break;
      case 'link': {
        const url = whole.replace(/[),.;:!?\]]+$/, '');
        out.push({ t: 'link', url, children: [{ t: 'text', v: url }] });
        push(whole.slice(url.length));
        break;
      }
      case 'email': out.push({ t: 'link', url: `mailto:${whole}`, children: [{ t: 'text', v: whole }] }); break;
      case 'phone': out.push({ t: 'link', url: `tel:+${phoneDigits(whole)}`, children: [{ t: 'text', v: whole }] }); break;
      case 'mention': out.push({ t: 'mention', v: whole }); break;
      case 'colour': out.push({ t: 'colour', colour: m[1] as TextColour, children: inline(m[2], rules) }); break;
      case 'highlight': out.push({ t: 'highlight', colour: m[1] as Highlight, children: inline(m[2], rules) }); break;
      default: out.push({ t: rule.kind, children: inline(m[1], rules) });
    }
    at = m.index + whole.length;
  }
  push(text.slice(at));
  return out;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^>(?: (.*))?$/;
const special = (row: string) => BULLET.test(row) || NUMBERED.test(row) || QUOTE.test(row);

function lines(text: string, rules: Rule[], out: Block[]) {
  const rows = text.split('\n');
  let i = 0;
  while (i < rows.length) {
    if (QUOTE.test(rows[i])) {
      const said: string[] = [];
      for (; i < rows.length && QUOTE.test(rows[i]); i += 1) said.push(QUOTE.exec(rows[i])![1] ?? '');
      out.push({ t: 'quote', children: inline(said.join('\n'), rules) });
      continue;
    }
    const list = BULLET.test(rows[i]) ? BULLET : NUMBERED.test(rows[i]) ? NUMBERED : null;
    if (list) {
      const ordered = list === NUMBERED;
      const items: Inline[][] = [];
      const numbers: number[] = [];
      for (; i < rows.length && list.test(rows[i]); i += 1) {
        const hit = list.exec(rows[i])!;
        items.push(inline(hit[ordered ? 2 : 1], rules));
        if (ordered) numbers.push(Number(hit[1]));
      }
      out.push({ t: 'list', ordered, items, ...(ordered ? { numbers } : {}) });
      continue;
    }
    const para: string[] = [];
    for (; i < rows.length && !special(rows[i]); i += 1) para.push(rows[i]);
    out.push({ t: 'para', children: inline(para.join('\n'), rules) });
  }
}

/** A whole message as blocks: code blocks first (nothing is formatted inside them), then lines. */
export function parseMessage(text: string, mentionNames: string[] = []): Block[] {
  const rules = rulesFor(mentionNames);
  const out: Block[] = [];
  const fence = /```\n?([\s\S]*?)```/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(text))) {
    if (m.index > at) lines(text.slice(at, m.index).replace(/\n$/, ''), rules, out);
    out.push({ t: 'codeblock', v: m[1].replace(/\n$/, '') });
    at = m.index + m[0].length;
  }
  if (at < text.length) lines(text.slice(at).replace(/^\n/, ''), rules, out);
  return out;
}

/** The words without markers — previews in the chats list and replies. */
export function plainText(text: string): string {
  let out = text.replace(/```/g, ' ').replace(/^> ?/gm, '');
  for (const r of RULES) {
    if (r.kind === 'link') continue;
    out = out.replace(new RegExp(r.re.source, 'g'), (_m, a: string, b: string) => (r.kind === 'colour' || r.kind === 'highlight' ? b : a));
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * The words for the clipboard ("Copy"): markers removed, but line breaks and
 * list dashes/numbers kept. A named link keeps its address so a paste still works.
 */
export function copyableText(text: string): string {
  let out = text.replace(/```\n?/g, '').replace(/^> ?/gm, '');
  for (const r of RULES) {
    if (r.kind === 'link') continue;
    out = out.replace(new RegExp(r.re.source, 'g'), (_m, a: string, b: string) => {
      if (r.kind === 'colour' || r.kind === 'highlight') return b;
      if (r.kind === 'named') return a === b ? a : `${a} (${b})`;
      return a;
    });
  }
  return out.replace(/[ \t]+$/gm, '').trim();
}

// ---- the editor's buttons (pure) ----

/** Wrap the selection in a marker ("*" bold), or put an empty pair at the caret. */
export function wrapSelection(text: string, start: number, end: number, open: string, close = open) {
  const picked = text.slice(start, end);
  return {
    text: `${text.slice(0, start)}${open}${picked}${close}${text.slice(end)}`,
    selection: { start: start + open.length, end: start + open.length + picked.length },
  };
}

/**
 * A link, as the website makes it: chosen words become "[words](https://)" with
 * the address selected for pasting; a chosen address becomes "[address](address)";
 * nothing chosen gives "[link text](https://)" with "link text" selected.
 */
export function insertLink(text: string, start: number, end: number) {
  const picked = text.slice(start, end);
  const put = (piece: string, from: number, length: number) => ({
    text: `${text.slice(0, start)}${piece}${text.slice(end)}`,
    selection: { start: start + from, end: start + from + length },
  });
  if (/^(https?:\/\/|mailto:)\S+$/.test(picked)) return put(`[${picked}](${picked})`, 1, picked.length);
  if (picked) return put(`[${picked}](https://)`, picked.length + 3, 'https://'.length);
  return put('[link text](https://)', 1, 'link text'.length);
}

const LINE_STARTS = {
  bullets: { has: BULLET, start: /^\s*[-*•]\s+/, add: () => '- ' },
  numbers: { has: NUMBERED, start: /^\s*\d{1,3}[.)]\s+/, add: (i: number) => `${i + 1}. ` },
  quote: { has: QUOTE, start: /^> ?/, add: () => '> ' },
} as const;
export type LineKind = keyof typeof LINE_STARTS;

/** Start the selected lines (or the caret's line) with "- ", "1. " or "> ", or take it off when all have it. */
export function toggleLines(text: string, start: number, end: number, kind: LineKind) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', Math.max(start, end));
  const to = nl === -1 ? text.length : nl;
  const rows = text.slice(from, to).split('\n');
  const { has, start: mark, add } = LINE_STARTS[kind];
  const all = rows.every((r) => has.test(r));
  const strip = (r: string) => Object.values(LINE_STARTS).reduce((s, k) => s.replace(k.start, ''), r);
  const block = rows.map((r, i) => (all ? r.replace(mark, '') : `${add(i)}${strip(r)}`)).join('\n');
  const caret = from + block.length;
  return { text: `${text.slice(0, from)}${block}${text.slice(to)}`, selection: { start: caret, end: caret } };
}
