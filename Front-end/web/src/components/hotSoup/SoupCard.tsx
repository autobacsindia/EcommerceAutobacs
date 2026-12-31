'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Flame, Loader2, MessageSquareWarning } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { soupKeys } from './keys';
import { HEAT_STYLE, heldFor, holderLabel, TEAMS, type Reason, type SoupItem } from './types';
import { DateTimeField } from '@/components/ui/DateField';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
const field = 'rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
export const NOTE_MAX = 300;

/** Why it is late + the next step / next date — saved straight from the list. */
export function ReasonForm({ item, reasons, onDone }: { item: SoupItem; reasons: Reason[]; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [nextAt, setNextAt] = useState('');
  const save = useMutation({
    mutationFn: () => apiClient.post(`/staff/hot-soup/${item.delayId}/reason`, {
      code, note: note.trim(), ...(nextAt ? { nextAt: new Date(nextAt).toISOString() } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: soupKeys.all });
      onDone();
    },
  });
  const needsNote = !!reasons.find((r) => r.code === code)?.noteRequired && note.trim().length < 3;
  return (
    <form
      aria-label={`Reason for ${item.ref}`}
      className="mt-3 grid gap-2 rounded-lg border border-gray-200 bg-white p-3 sm:grid-cols-[1fr_1.4fr_auto]"
      onSubmit={(e) => { e.preventDefault(); if (code && !needsNote) save.mutate(); }}
    >
      <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
        Why is it late?
        <select aria-label="Reason" className={field} value={code} onChange={(e) => setCode(e.target.value)}>
          <option value="">Pick one…</option>
          {reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
        Next step {needsNote ? '(required)' : '(optional)'}
        <input aria-label="Next step" className={field} value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Calling the customer at 11 tomorrow" />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-gray-700">
        Follow up on
        <DateTimeField aria-label="Follow up on" className={field} value={nextAt} onChange={(v) => setNextAt(v)} />
      </label>
      <div className="flex gap-2 sm:col-span-3">
        <button type="submit" disabled={!code || needsNote || save.isPending} className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}>
          {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save
        </button>
        <button type="button" onClick={onDone} className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}>Cancel</button>
        {save.isError && <p role="alert" className="self-center text-xs text-red-700">{errorMessage(save.error, 'Could not save the reason.')}</p>}
      </div>
    </form>
  );
}

/** One piece of soup: how hot, what it is, how long it has been held, where it opens. */
export default function SoupCard({ item, admin, showOwner = false, reasons }: {
  item: SoupItem; admin: boolean; showOwner?: boolean; reasons?: Reason[];
}) {
  const [giving, setGiving] = useState(false);
  const s = HEAT_STYLE[item.heat];
  const href = admin ? item.hrefAdmin : item.hrefTeam;
  const canReason = !!reasons && item.late && !!item.delayId;
  return (
    <article className={`rounded-xl border p-3 ${s.card}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${s.chip}`}>
              {item.heat === 'burning' || item.heat === 'hot' ? <Flame aria-hidden className="h-3 w-3" /> : null}{s.label}
            </span>
            <span className="text-xs font-medium text-gray-500">{item.sourceLabel}</span>
          </div>
          <p className="mt-1 truncate text-sm font-semibold text-gray-900">{item.ref ? `${item.ref} · ` : ''}{item.stageLabel}</p>
          {item.title && <p className="truncate text-sm text-gray-700">{item.title}</p>}
        </div>
        {href && (
          <Link href={href} aria-label={`Open ${item.ref || item.stageLabel}`} className="shrink-0 rounded-lg p-1.5 text-gray-500 hover:bg-white hover:text-gray-900">
            <ExternalLink className="h-4 w-4" />
          </Link>
        )}
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/80" aria-hidden>
        <div className={`h-full ${s.bar}`} style={{ width: `${Math.min(100, item.pct / 2)}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-gray-600">
        Held {heldFor(item.heldMin)} · {item.pct}% of its time · {item.late ? 'was due' : 'due'} {formatDateTimeIST(item.dueAt)}
        {showOwner && <> · <span className="font-medium text-gray-800">{holderLabel(item.owner)}</span>{item.owner.team && item.owner.source !== 'team' ? ` (${TEAMS[item.owner.team] || item.owner.team})` : ''}</>}
      </p>
      {item.subject === 'task' && item.owner.source === 'team' && (
        <p className="mt-1 text-xs font-medium text-gray-800">Whoever had this has left. Open it to mark it done, take it over or give it to someone.</p>
      )}
      {item.lastReason && (
        <p className="mt-1 text-xs text-gray-700">
          <MessageSquareWarning aria-hidden className="mr-1 inline h-3.5 w-3.5 text-gray-500" />
          {reasons?.find((r) => r.code === item.lastReason!.code)?.label || item.lastReason.code}
          {item.lastReason.note ? ` — ${item.lastReason.note}` : ''}
          {item.lastReason.nextAt ? ` · next ${formatDateTimeIST(item.lastReason.nextAt)}` : ''}
        </p>
      )}
      {canReason && !giving && (
        <button type="button" onClick={() => setGiving(true)} className={`${btn} mt-2 border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}>
          {item.lastReason ? 'Update reason' : 'Give a reason'}
        </button>
      )}
      {canReason && giving && <ReasonForm item={item} reasons={reasons!} onDone={() => setGiving(false)} />}
    </article>
  );
}
