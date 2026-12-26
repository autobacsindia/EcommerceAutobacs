'use client';

import { Fragment } from 'react';
import { Loader2 } from 'lucide-react';
import { PLAIN, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { dayLabel, monthLabel } from '@/lib/monthGrid';
import { useCalendarHistory } from './api';
import { ChangeText } from './CompanyEventPopup';
import { LAYERS, type HistoryRow } from './types';

const KINDS: Record<HistoryRow['kind'], string> = { event: 'Event', holiday: LAYERS.holiday.one, salary: '', leave: 'Leave or on-duty', home: LAYERS.home.one };
const about = (r: HistoryRow) => [
  KINDS[r.kind],
  r.month ? monthLabel(`${r.month}-01`) : r.day ? `${dayLabel(r.day)}${r.endDay && r.endDay !== r.day ? ` to ${dayLabel(r.endDay)}` : ''}` : '',
].filter(Boolean).join(', ');

/** Every change to what this person may change, newest first. Nothing here can be edited or removed. */
export default function HistoryPanel({ onOpen }: { onOpen: (eventId: string) => void }) {
  const q = useCalendarHistory();
  if (q.isPending) return <p className="flex items-center gap-2 py-6 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (!q.data) return <div className="space-y-3"><Problem>{errorMessage(q.error, 'Could not load the history.')}</Problem><button type="button" className={PLAIN} onClick={() => q.refetch()}>Try again</button></div>;
  const rows = q.data.pages.flatMap((p) => p.changes);
  return (
    <div className="space-y-4">
      {!rows.length && <p className="text-sm text-gray-600">Nothing has been changed yet.</p>}
      <ul className="divide-y divide-gray-200 text-sm text-gray-800">
        {rows.map((r) => (
          <li key={r.key} className="py-3 first:pt-0">
            <p className="break-words font-semibold text-gray-900">
              {r.eventId ? <button type="button" className="text-left underline decoration-gray-300 underline-offset-2 hover:decoration-gray-700" onClick={() => onOpen(r.eventId!)}>{r.title}</button> : <Fragment>{r.title}</Fragment>}
              <span className="ml-2 text-xs font-normal text-gray-600">{about(r)}</span>
            </p>
            <ChangeText c={r} />
          </li>
        ))}
      </ul>
      {q.isFetchNextPageError && <Problem>Could not load more. Try again.</Problem>}
      {q.hasNextPage && <button type="button" className={PLAIN} disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{q.isFetchingNextPage ? 'Loading…' : 'Show older'}</button>}
    </div>
  );
}
