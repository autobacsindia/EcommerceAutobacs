'use client';

import { Loader2 } from 'lucide-react';
import { PLAIN, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { dayLabel } from '@/lib/monthGrid';
import { useCompanyEvent } from './api';
import { scopesFor, whenWords, type MoveScope, type When } from './move';
import type { CompanyEvent, CompanyOccurrence } from './types';

/** A repeating event was dragged: which dates move? */
export default function MoveBox({ item, to, today, onPick, onClose }: { item: CompanyOccurrence; to: When; today: string; onPick: (scope: MoveScope, e: CompanyEvent) => void; onClose: () => void }) {
  const q = useCompanyEvent(item.id);
  if (q.isPending) return <p className="flex items-center gap-2 py-4 text-sm text-gray-600"><Loader2 aria-hidden className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (!q.data) return <Problem>{errorMessage(q.error, 'Could not open this. Try again.')}</Problem>;
  const e = q.data;
  const label: Record<MoveScope, string> = { one: `Only ${dayLabel(item.day)}`, following: 'This and later dates', all: 'All dates' };
  const scopes = scopesFor(e, item, to);
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-900">Move “{item.title}” from {whenWords(item)} to <b>{whenWords(to)}</b>{to.endTime && to.endTime !== item.endTime && item.day === to.day && item.time === to.time ? ', with a new end time' : ''}? It repeats.</p>
      {scopes.length === 1 && <p className="text-xs text-gray-600">It is on every day, so only one date can go to another day.</p>}
      {scopes.includes('all') && e.day < today && <p className="text-xs text-gray-600">“All dates” also changes the past ones.</p>}
      <div className="flex flex-wrap gap-2">
        {scopes.map((s, n) => <button key={s} type="button" data-autofocus={n === 0 || undefined} className={PLAIN} onClick={() => onPick(s, e)}>{label[s]}</button>)}
        <button type="button" className={PLAIN} onClick={onClose}>Do not move</button>
      </div>
    </div>
  );
}
