'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { entityHref, type Viewer } from '@/lib/entityLinks';
import type { SprocketRef } from './sprocketApi';

/**
 * Sprocket's reply as plain React (never HTML): paragraphs, "•"/"-" bullets,
 * **bold**, and [[ref_n]] markers turned into small links.
 *
 * A marker becomes a link only when (a) the server returned that ref with
 * this answer — so a marker the model made up matches nothing — and (b) this
 * viewer has a page for it (entityHref, the same table every panel ID uses).
 * Fixed paths are limited to the panel and product pages.
 */

const SAFE_PATH = /^\/(admin|team|products)\/[A-Za-z0-9\-._~%/?=&]*$/;

export function refHref(ref: SprocketRef, viewer: Viewer): string | null {
  if (ref.type) return entityHref(ref.type, { id: ref.id, query: ref.query }, viewer);
  if (ref.href && SAFE_PATH.test(ref.href) && !ref.href.includes('..')) return ref.href;
  return null;
}

const MARKER = /\[\[(ref_\d+)\]\]/g;
const BOLD = /\*\*([^*]+)\*\*/g;

/** Text with markers and **bold** → React nodes. Unknown or unlinkable markers vanish. */
function inline(text: string, refs: Map<string, SprocketRef>, viewer: Viewer, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(MARKER)) {
    out.push(...bold(text.slice(last, m.index), `${keyBase}-t${i}`));
    const ref = refs.get(m[1]);
    const href = ref ? refHref(ref, viewer) : null;
    if (ref && href) {
      const external = href.startsWith('/products/');
      out.push(
        <Link
          key={`${keyBase}-r${i}`}
          href={href}
          {...(external ? { target: '_blank', rel: 'noopener' } : {})}
          aria-label={`Open ${ref.label}`}
          title={`Open ${ref.label}`}
          className="mx-0.5 inline-flex translate-y-0.5 items-center rounded bg-sky-50 px-1 text-sky-700 hover:bg-sky-100 hover:text-sky-900"
        >
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>,
      );
    }
    last = (m.index ?? 0) + m[0].length;
    i += 1;
  }
  out.push(...bold(text.slice(last), `${keyBase}-end`));
  return out;
}

function bold(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(BOLD)) {
    if ((m.index ?? 0) > last) out.push(text.slice(last, m.index));
    out.push(<strong key={`${keyBase}-b${i}`}>{m[1]}</strong>);
    last = (m.index ?? 0) + m[0].length;
    i += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const BULLET = /^\s*(?:[•\-*]|\d+[.)])\s+/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** A number-ish cell ("₹2,500", "12", "45%") lines up on the right. */
const NUMERIC = /^[₹$]?\s?-?[\d,]+(\.\d+)?\s?%?$/;

type Block = { kind: 'table' | 'list' | 'text'; lines: string[] };

/** One paragraph → runs of table rows, bullet lines and plain lines. */
function blocks(p: string): Block[] {
  const out: Block[] = [];
  for (const line of p.split('\n')) {
    const kind: Block['kind'] = TABLE_ROW.test(line) ? 'table' : BULLET.test(line) ? 'list' : 'text';
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.lines.push(line);
    else out.push({ kind, lines: [line] });
  }
  return out;
}

function Table({ lines, refs, viewer, keyBase }: { lines: string[]; refs: Map<string, SprocketRef>; viewer: Viewer; keyBase: string }) {
  const rows = lines.filter((l) => !TABLE_RULE.test(l)).map(cells);
  const hasHeader = lines.length > 1 && TABLE_RULE.test(lines[1]);
  const head = hasHeader ? rows[0] : null;
  const body = hasHeader ? rows.slice(1) : rows;
  const width = Math.max(...rows.map((r) => r.length));
  const numericCol = Array.from({ length: width }, (_, c) => body.length > 0 && body.every((r) => !r[c] || NUMERIC.test(r[c].replace(/\*\*/g, ''))));
  return (
    <div className="-mx-1 overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
      <table className="w-full border-collapse text-left text-[13px]">
        {head && (
          <thead className="bg-gradient-to-r from-sky-50 to-indigo-50 text-xs uppercase tracking-wide text-sky-900">
            <tr>
              {head.map((h, c) => (
                <th key={`${keyBase}-h${c}`} scope="col" className={`px-3 py-2 font-semibold ${numericCol[c] ? 'text-right' : ''}`}>{inline(h, refs, viewer, `${keyBase}-h${c}`)}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((r, ri) => (
            <tr key={`${keyBase}-r${ri}`} className="border-t border-gray-100 odd:bg-white even:bg-gray-50/60">
              {Array.from({ length: width }, (_, c) => (
                <td key={`${keyBase}-r${ri}c${c}`} className={`px-3 py-1.5 align-top ${numericCol[c] ? 'text-right tabular-nums font-medium text-gray-900' : 'text-gray-700'}`}>
                  {inline(r[c] ?? '', refs, viewer, `${keyBase}-r${ri}c${c}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SprocketText({ text, refs = [], viewer }: { text: string; refs?: SprocketRef[]; viewer: Viewer }) {
  const byKey = new Map(refs.map((r) => [r.key, r]));
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="space-y-2.5">
      {paragraphs.flatMap((p, pi) => blocks(p).map((b, bi) => {
        const key = `p${pi}b${bi}`;
        if (b.kind === 'table') return <Table key={key} lines={b.lines} refs={byKey} viewer={viewer} keyBase={key} />;
        if (b.kind === 'list') {
          return (
            <ul key={key} className="space-y-1.5 pl-1">
              {b.lines.map((l, li) => (
                <li key={`${key}l${li}`} className="flex gap-2">
                  <span aria-hidden="true" className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500" />
                  <span>{inline(l.replace(BULLET, ''), byKey, viewer, `${key}l${li}`)}</span>
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={key} className="whitespace-pre-line">
            {inline(b.lines.join('\n').replace(/^#+\s*/gm, ''), byKey, viewer, key)}
          </p>
        );
      }))}
    </div>
  );
}

/** While streaming, hide half-typed markers ("[[ref_" at the end) so they don't flash. */
export const streamingText = (text: string) => text.replace(/\[\[[^\]]*$/, '');
