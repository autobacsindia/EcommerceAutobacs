'use client';

import { useEffect, useState } from 'react';
import { FIELD, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { dayLabel } from '@/lib/monthGrid';
import { useCompanySearch } from './api';
import type { OpenItem } from './ItemChip';
import { itemTime, lookOf, spoken, type FeedItem } from './types';

const WAIT_MS = 300;
const SHORTEST = 2;

function Found({ title, items, onOpen }: { title: string; items: FeedItem[]; onOpen: OpenItem }) {
  if (!items.length) return null;
  return (
    <section aria-label={title}>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-600">{title}</h3>
      <ul>
        {items.map((i) => {
          const look = lookOf(i);
          return (
            <li key={i.key}><button type="button" onClick={(e) => onOpen(i, e.currentTarget.getBoundingClientRect())} aria-label={`${dayLabel(i.day)} ${i.day.slice(0, 4)}, ${spoken(i)}`} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100">
              <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-3.5 w-3.5" /></span>
              <span className="min-w-0"><span className="block break-words text-sm font-medium text-gray-900">{i.title}</span>
                <span className="block text-xs text-gray-600">{[`${dayLabel(i.day)} ${i.day.slice(0, 4)}`, itemTime(i), i.kind === 'company' && i.repeat && 'repeats', i.kind === 'company' && i.location].filter(Boolean).join(' · ')}</span></span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
}

/** Finds events and holidays by their words. The server looks only at what this person may see. */
export default function SearchPanel({ text, onText, onOpen }: { text: string; onText: (t: string) => void; onOpen: OpenItem }) {
  const [asked, setAsked] = useState(text.trim());
  useEffect(() => { const t = setTimeout(() => setAsked(text.trim()), WAIT_MS); return () => clearTimeout(t); }, [text]);
  const q = useCompanySearch(asked.length >= SHORTEST ? asked : '');
  const items = asked.length >= SHORTEST ? q.data?.items ?? [] : [];
  const today = q.data?.today ?? '';
  return (
    <div className="space-y-4">
      <input data-autofocus type="search" aria-label="Search events" value={text} maxLength={80} placeholder="Title, details or place" onChange={(e) => onText(e.target.value)} className={`${FIELD} text-base`} />
      <Problem>{q.isError && errorMessage(q.error, 'Could not search. Check your internet and try again.')}</Problem>
      <p role="status" className="text-sm text-gray-600">{asked.length < SHORTEST ? 'Meetings, events and holidays, from a year back to two years ahead.' : q.isFetching ? 'Searching…' : q.isSuccess && !items.length ? 'Nothing found.' : q.data?.more ? 'Showing the newest 50. Add a word to narrow it.' : ''}</p>
      <Found title="Coming" items={items.filter((i) => i.endDay >= today)} onOpen={onOpen} />
      <Found title="Past" items={items.filter((i) => i.endDay < today).reverse()} onOpen={onOpen} />
    </div>
  );
}
