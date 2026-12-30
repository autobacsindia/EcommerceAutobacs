'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useOrderClaims } from '@/hooks/queries/useOrderClaims';
import { errorText, fmtDateTime } from '@/lib/googleReviews';
import { CLAIM_STATUS, pointsText, type ClaimFilter, type OrderClaim } from '@/lib/orderClaims';
import ClaimDecision from './ClaimDecision';
import OrderSummary from './OrderSummary';

const TABS: { key: ClaimFilter; label: string }[] = [
  { key: 'waiting', label: 'Waiting' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
];

/** `mine` — the salesperson's own claims; `queue` — everyone's, with the decision. */
export default function ClaimList({ mode }: { mode: 'mine' | 'queue' }) {
  const [status, setStatus] = useState<ClaimFilter>(mode === 'queue' ? 'waiting' : 'all');
  const [done, setDone] = useState('');
  const q = useOrderClaims(mode, status);
  const rows = q.data?.pages.flatMap((p) => p.claims) ?? [];
  const waiting = q.data?.pages[0]?.waitingCount;

  return (
    <section className="space-y-3" aria-labelledby={`claims-${mode}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`claims-${mode}`} className="text-lg font-semibold text-gray-900">{mode === 'mine' ? 'My claims' : 'Claims to check'}</h2>
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
          {TABS.map((t) => (
            <button key={t.key} type="button" aria-pressed={status === t.key} onClick={() => setStatus(t.key)}
              className={`rounded-md px-3 py-1 text-sm ${status === t.key ? 'bg-white font-medium text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}>
              {t.label}{t.key === 'waiting' && waiting ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs font-semibold text-amber-900">{waiting}</span> : null}
            </button>
          ))}
        </div>
      </div>
      {done && <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{done}</p>}

      {q.error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{errorText(q.error, 'Could not load the claims. Please try again.')}</p>
      ) : !q.data ? (
        <div aria-label="Loading claims" className="space-y-2">{[0, 1].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-gray-100" />)}</div>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-500">
          {mode === 'queue' && status === 'waiting' ? 'Nothing waiting. New claims from GTM will show here.' : status === 'all' ? 'No claims yet.' : `No ${status} claims.`}
        </p>
      ) : (
        <ul className="space-y-2">{rows.map((c) => <ClaimRow key={c.id} c={c} mode={mode} onDone={setDone} />)}</ul>
      )}

      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Load more
        </button>
      )}
    </section>
  );
}

function ClaimRow({ c, mode, onDone }: { c: OrderClaim; mode: 'mine' | 'queue'; onDone: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const s = CLAIM_STATUS[c.status];
  // A seller can open an order only once it is credited to them.
  const opens = mode === 'queue' || (c.status === 'approved' && !c.movedTo);
  const typed = [c.customerName, c.customerPhone, c.customerEmail].filter(Boolean).join(' · ');
  return (
    <li className="space-y-2 rounded-xl border border-gray-200 bg-white p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}>{s.text}</span>
            {mode === 'queue' && <span className="font-medium text-gray-900">{c.submittedBy.name}</span>}
            <span className="text-xs text-gray-500">{fmtDateTime(c.createdAt)}</span>
          </p>
          {typed && <p className="break-words text-gray-900">{typed}</p>}
          {c.orderRef && !c.order && <p className="break-words text-gray-600">Order ID given: {c.orderRef} <span className="text-gray-500">(not matched)</span></p>}
          {c.note && <p className="whitespace-pre-wrap break-words text-gray-600">{c.note}</p>}
        </div>
        {mode === 'queue' && c.status === 'waiting' && (
          <button type="button" aria-expanded={open} onClick={() => { setOpen((v) => !v); onDone(''); }}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">{open ? 'Close' : 'Check'}</button>
        )}
      </div>

      {c.order && !open && (
        <div className="rounded-lg bg-gray-50 p-2">
          <OrderSummary order={c.order} link={opens}>
            {c.status === 'waiting' && c.order.block && <p className="mt-1 text-xs text-amber-800">{c.order.block.text}</p>}
          </OrderSummary>
        </div>
      )}
      {!!c.alsoClaimedBy?.length && c.status === 'waiting' && <p className="text-amber-800">Also claimed by {c.alsoClaimedBy.join(', ')}.</p>}
      {c.status === 'approved' && (
        <p className="text-green-700">
          {c.movedTo ? <span className="text-amber-800">This order was later moved to {c.movedTo}. </span> : null}
          {c.points === null ? 'Points will show after the payment check.' : <b>{pointsText(c.points)}</b>}
          {c.decidedByName && <span className="text-gray-500"> · approved by {c.decidedByName}</span>}
        </p>
      )}
      {c.status === 'rejected' && <p className="break-words text-red-700">Reason: {c.reason}{c.decidedByName && <span className="text-gray-500"> · {c.decidedByName}</span>}</p>}
      {open && c.status === 'waiting' && <ClaimDecision claim={c} onDone={(m) => { setOpen(false); onDone(m); }} />}
    </li>
  );
}
