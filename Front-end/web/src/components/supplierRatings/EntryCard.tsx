'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import EntityLink from '@/components/ui/EntityLink';
import { quoted, showActionMessage } from '@/components/ui/ActionMessage';
import { supplierKeys } from '@/components/payments/suppliers';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import FeedbackForm from './FeedbackForm';
import { correctFeedback, ratingKeys, type FeedbackEntry, type FeedbackOptions, type FeedbackVersion } from './api';

function Version({ v }: { v: FeedbackVersion }) {
  return (
    <div className="space-y-1.5 text-sm">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1 font-semibold text-gray-900"><Star className="h-4 w-4 fill-amber-400 text-amber-500" aria-hidden />{v.score.toFixed(1)}<span className="sr-only"> out of 5</span></span>
        {v.scores.map((s) => <span key={s.key} className="text-gray-600">{s.label} <span className="font-medium text-gray-900">{s.score ?? 'can’t say'}</span></span>)}
      </p>
      {v.problems.length > 0 && (
        <p className="flex flex-wrap gap-1.5">{v.problems.map((p) => <span key={p.key} className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">{p.label}</span>)}</p>
      )}
      {v.comment && <p className="whitespace-pre-line break-words text-gray-800">{v.comment}</p>}
      <p className="text-xs text-gray-500">{v.byName || 'Staff'}, {formatDateTimeIST(v.at)}{v.reason ? `. Corrected: ${v.reason}` : ''}</p>
    </div>
  );
}

/** One saved entry, its earlier versions, and "Correct" for whoever may. `showOrder`: on the supplier's page. */
export default function EntryCard({ entry, options, showOrder = false }: { entry: FeedbackEntry; options: FeedbackOptions; showOrder?: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
      {showOrder && (
        <p className="text-sm text-gray-700">
          <EntityLink type="order" id={entry.orderId} value={entry.orderNumber} label="Order number" copy={false} />
          {entry.orderDate ? ` · ${formatDateIST(entry.orderDate)}` : ''} · {entry.items.join(', ')}
        </p>
      )}
      <Version v={entry} />
      <div className="flex flex-wrap gap-3 text-sm">
        {entry.can.correct && !editing && <button type="button" className="font-medium text-blue-700 hover:underline" onClick={() => setEditing(true)}>Correct this</button>}
        {entry.earlier.length > 0 && (
          <button type="button" aria-expanded={open} className="text-gray-600 hover:underline" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'} earlier version{entry.earlier.length === 1 ? '' : `s (${entry.earlier.length})`}
          </button>
        )}
      </div>
      {open && <ul className="space-y-3 border-l-2 border-gray-200 pl-3 opacity-80">{entry.earlier.map((v) => <li key={v.at}><Version v={v} /></li>)}</ul>}
      {editing && (
        <FeedbackForm supplierName={entry.supplierName} options={options} entry={entry} onCancel={() => setEditing(false)}
          onSave={async (body, reason) => {
            await correctFeedback(entry.id, { ...body, reason, rev: entry.rev });
            setEditing(false);
            showActionMessage({ id: `supplier-feedback:${entry.id}`, title: `Feedback corrected for ${entry.supplierName}`, detail: `Order ${entry.orderNumber}. Reason: ${quoted(reason)}. The earlier version is kept.` });
            await Promise.all([ratingKeys.all, supplierKeys.all].map((queryKey) => qc.invalidateQueries({ queryKey })));
          }} />
      )}
    </div>
  );
}
