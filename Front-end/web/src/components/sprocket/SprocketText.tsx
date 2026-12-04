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

export default function SprocketText({ text, refs = [], viewer }: { text: string; refs?: SprocketRef[]; viewer: Viewer }) {
  const byKey = new Map(refs.map((r) => [r.key, r]));
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="space-y-2">
      {paragraphs.map((p, pi) => {
        const lines = p.split('\n');
        if (lines.every((l) => BULLET.test(l))) {
          return (
            <ul key={`p${pi}`} className="list-disc space-y-1 pl-5">
              {lines.map((l, li) => <li key={`p${pi}l${li}`}>{inline(l.replace(BULLET, ''), byKey, viewer, `p${pi}l${li}`)}</li>)}
            </ul>
          );
        }
        return (
          <p key={`p${pi}`} className="whitespace-pre-line">
            {inline(p.replace(/^#+\s*/gm, ''), byKey, viewer, `p${pi}`)}
          </p>
        );
      })}
    </div>
  );
}

/** While streaming, hide half-typed markers ("[[ref_" at the end) so they don't flash. */
export const streamingText = (text: string) => text.replace(/\[\[[^\]]*$/, '');
