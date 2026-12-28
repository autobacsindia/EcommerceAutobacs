'use client';

import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Loader2, SlidersHorizontal } from 'lucide-react';
import { ListAmountRange, ListClear, ListDateRange, ListSearch, ListSelect, listField } from '@/components/panel/ListControls';
import { formatDateIST } from '@/lib/datetime';
import { useListParams } from '@/lib/hooks/useListParams';
import { STATUS_TONE, errorMessage, paidHow, rupees, type PaymentRequest } from './api';
import CourierPicker, { type PickedCourier } from './CourierPicker';
import { COURIER_TABS, courierKeys, listCourierPayments } from './couriers';
import HoldLine from './HoldLine';
import PaymentRequestDetail from './PaymentRequestDetail';

const SORTS = [
  { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' },
  { value: 'amount_desc', label: 'Amount: high to low' }, { value: 'amount_asc', label: 'Amount: low to high' },
] as const;
const FILTER_KEYS = ['q', 'partner', 'from', 'to', 'min', 'max'] as const;
const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium ${on ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`;

/** "UPI · ref 4123 · paid 27 Dec 2026" — only what was given. '' when it is not paid. */
export function paidLine(r: PaymentRequest): string {
  const p = r.status === 'paid' && r.payment
    ? { method: r.payment.method, reference: r.payment.reference, on: r.payment.transactionAt || (r.paidAlready ? null : r.payment.paidAt) }
    : r.paidAlready;
  if (!p) return '';
  return [p.method && paidHow(p.method), p.reference && `ref ${p.reference}`, p.on ? `paid ${formatDateIST(p.on)}` : 'paid, date not given'].filter(Boolean).join(' · ');
}

/**
 * Every courier payment, by where it stands, with search and filters kept in the address.
 * A row opens the payment (approve / hold / edit / slip from there). Used on Payments →
 * Courier expenses and on the Courier partners page: one list, one set of records.
 */
export default function CourierPaymentsList({ initial = 'all' }: { initial?: string }) {
  // `state`, not `tab`: the Payments page keeps its own tab in the address.
  const { values: v, set, clear } = useListParams({ state: initial, sort: 'newest', q: '', partner: '', from: '', to: '', min: '', max: '', open: '' });
  const [picked, setPicked] = useState<PickedCourier | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const tab = COURIER_TABS.some((t) => t.value === v.state) ? v.state : initial;
  const params: Record<string, string> = {
    tab, ...(v.sort !== 'newest' ? { sort: v.sort } : {}),
    ...Object.fromEntries(FILTER_KEYS.filter((k) => v[k]).map((k) => [k, v[k]])),
  };
  const filtered = FILTER_KEYS.some((k) => v[k]);
  const filtersOn = [v.partner, v.from || v.to, v.min || v.max].filter(Boolean).length;
  const q = useInfiniteQuery({
    queryKey: courierKeys.payments(params),
    queryFn: ({ pageParam }) => listCourierPayments(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
  });
  const rows = q.data?.pages.flatMap((p) => p.requests) ?? [];
  // Opened from a link: the address has the partner's id only; its name is on any of its rows.
  const chosen = v.partner
    ? (picked?.id === v.partner ? picked : { id: v.partner, name: rows.find((r) => r.courierPartner?.id === v.partner)?.payee.name || 'Chosen partner' })
    : null;

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Courier payments" className="flex flex-wrap gap-2">
        {COURIER_TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => set({ state: t.value })} className={pill(tab === t.value)}>{t.label}</button>
        ))}
      </div>

      <div role="search" aria-label="Search and filter courier payments" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch value={v.q} onChange={(text) => set({ q: text.trim() })} label="Search courier payments"
            placeholder="Search PR number, courier, order no., amount, reference, remarks" />
          <ListSelect label="Sort" value={v.sort} onChange={(s) => set({ sort: s })} options={SORTS} />
          <button type="button" onClick={() => setShowFilters((x) => !x)} aria-expanded={showFilters} aria-controls="courier-filters"
            className={`${listField} inline-flex items-center gap-1.5 sm:hidden`}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden /> Filters{filtersOn ? ` · ${filtersOn} on` : ''}
          </button>
        </div>
        <div id="courier-filters" className={`${showFilters ? 'flex' : 'hidden'} flex-wrap items-start gap-2 sm:flex`}>
          <div className="w-full sm:w-64">
            <label htmlFor="courier-filter" className="sr-only">Courier partner</label>
            <CourierPicker id="courier-filter" allowInactive placeholder="All courier partners" picked={chosen}
              onPick={(p) => { setPicked(p); set({ partner: p?.id ?? '' }); }} />
          </div>
          <ListDateRange label="Recorded on" from={v.from} to={v.to} onChange={(from, to) => set({ from, to })} />
          <ListAmountRange min={v.min} max={v.max} onChange={(min, max) => set({ min, max })} />
          {filtered && <ListClear onClear={() => clear(['state', 'sort', 'open'])} />}
        </div>
      </div>

      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load courier payments.')}</p>}
      {q.isSuccess && rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
          {filtered ? 'No courier payments match. Try fewer words or clear the filters.' : 'No courier payments here.'}
        </p>
      )}
      {rows.length > 0 && (
        <ul aria-label="Courier payments" className={`divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
          {rows.map((r) => {
            const paid = paidLine(r);
            return (
              <li key={r.id}>
                <button type="button" onClick={() => set({ open: r.id })} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50">
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-sm font-medium text-gray-900">{r.number} · {r.payee.name || 'Courier not given'}{r.order ? ` · Order ${r.order.number}` : ''}</span>
                    {paid && <span className="block break-words text-xs text-gray-700">{paid}</span>}
                    {!!r.missing?.length && <span className="block text-xs font-medium text-yellow-900">Still missing: {r.missing.join(', ').toLowerCase()}</span>}
                    <span className="block text-xs text-gray-500">{r.teamLabel} · {r.requestedBy} · {formatDateIST(r.createdAt)}</span>
                    <HoldLine hold={r.hold ?? null} />
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-semibold text-gray-900">{r.amount ? rupees(r.amount) : 'No amount'}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.status]}`}>{r.statusLabel}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
      {v.open && <PaymentRequestDetail id={v.open} onClose={() => set({ open: '' })} />}
    </div>
  );
}
