'use client';

import { Suspense } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import EntityLink from '@/components/ui/EntityLink';
import toast from 'react-hot-toast';
import { copyText } from '@/components/ui/CopyId';
import { useListParams } from '@/lib/hooks/useListParams';
import apiClient from '@/lib/api-client';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { rupees } from '@/components/staff/sales/types';
import OnOrderApprovals from './OnOrderApprovals';
import StaffBookingActions from './StaffBookingActions';
import { preOrderKeys, type PreOrderStage, type StaffBooking } from './staffApi';

/** Whose approvals and bookings this person sees. The server checks every call. */
export type PreOrderAccess = 'bookings' | 'approvals' | 'both';
const APPROVE = { value: 'approve', label: 'To approve' };
const TABS = [
  { value: 'waiting', label: 'Waiting for stock' },
  { value: 'balance', label: 'Balance to pay' },
  { value: 'overdue', label: 'Overdue: decide' },
  { value: 'paid', label: 'Paid in full' },
  { value: 'refund', label: 'Refund to send' },
  { value: 'closed', label: 'Closed' },
];
const STAGE: Record<PreOrderStage, [label: string, tone: string]> = {
  can_cancel: ['Do not buy yet', 'bg-amber-100 text-amber-800'],
  waiting_stock: ['Waiting for stock', 'bg-blue-100 text-blue-800'],
  balance_due: ['Balance to pay', 'bg-amber-100 text-amber-800'],
  overdue: ['Balance overdue', 'bg-red-100 text-red-800'],
  paid: ['Paid in full', 'bg-green-100 text-green-800'],
  closed: ['Closed', 'bg-gray-200 text-gray-700'],
};
const DID = { ready: 'Marked ready to dispatch', more_time: 'Gave more time', token_kept: 'Closed, token kept', extended: 'Moved the dispatch date', cancelled: 'Cancelled with a full refund' };
const REFUND = { due: 'Refund to send', processing: 'Refund on its way', failed: 'Refund failed', completed: 'Refunded' };
type Page = { bookings: StaffBooking[]; nextCursor: string | null };

/** Every confirmed pre-order, for accounts, operations, GTM and the admin. Keyset-paged by the server. */
export default function StaffPreOrders({ access = 'bookings' }: { access?: PreOrderAccess }) {
  if (access === 'approvals') return <OnOrderApprovals />;
  return <Suspense fallback={null}><Bookings tabs={access === 'both' ? [APPROVE, ...TABS] : TABS} /></Suspense>;
}

function Bookings({ tabs }: { tabs: typeof TABS }) {
  const { values, set } = useListParams({ view: 'waiting' });
  const view = tabs.some((t) => t.value === values.view) ? values.view : 'waiting';
  const list = useInfiniteQuery({
    enabled: view !== APPROVE.value,
    queryKey: preOrderKeys.list(view),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => (await apiClient.get(`/staff/pre-orders?view=${view}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`)) as unknown as Page,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.bookings) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={t.value === view} onClick={() => set({ view: t.value })}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${t.value === view ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}>{t.label}</button>
        ))}
      </div>
      {view === APPROVE.value && <OnOrderApprovals />}
      {list.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {list.isError && <p role="alert" className="text-sm text-red-700">Could not load the list.</p>}
      {list.isSuccess && view !== APPROVE.value && !rows.length && <p className="text-sm text-gray-500">No pre-orders here.</p>}
      <ul className="space-y-3">{rows.map((b) => <Booking key={b.id} b={b} />)}</ul>
      {list.hasNextPage && <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold">Load more</button>}
    </div>
  );
}

async function copyLink(url: string) {
  if (await copyText(url)) toast.success('Payment link copied');
  else toast.error('Could not copy the link');
}

function Booking({ b }: { b: StaffBooking }) {
  const [label, tone] = STAGE[b.stage];
  return (
    <li className="rounded-lg bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-gray-900">
            <EntityLink type="order" id={b.id} value={b.bookingId} label="Booking ID" />{' · '}{b.customer.name}{b.customer.city ? `, ${b.customer.city}` : ''}
          </p>
          <p className="text-xs text-gray-600">{b.customer.phone} · booked {formatDateIST(b.confirmedAt)}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{label}</span>
      </div>
      <p className="mt-2 text-sm text-gray-900">{b.product}</p>
      <p className="text-xs text-gray-600">{b.vehicle} · changes to the vehicle: {b.modifications}</p>
      <p className="mt-2 text-sm text-gray-800">
        Price {rupees(b.price)} · token paid {rupees(b.token)}
        {b.freight !== null && ` · freight ${rupees(b.freight)}`}
        {b.balance > 0 && <strong> · to pay {rupees(b.balance)}{b.freight === null && ' plus freight'}</strong>}
      </p>
      <p className="text-xs text-gray-600">
        {b.stage === 'can_cancel' && `The customer can cancel until ${formatDateTimeIST(b.cancelUntil)}.`}
        {['waiting_stock', 'paid'].includes(b.stage) && !b.lateCancel && `Dispatch by ${formatDateIST(b.outerDate)}.`}
        {b.expectedBy && ['can_cancel', 'waiting_stock'].includes(b.stage) && ` Expected by ${formatDateIST(b.expectedBy)}.`}
        {b.lateCancel && `Past the dispatch date of ${formatDateIST(b.outerDate)}: the customer may cancel for a full refund.`}
        {['balance_due', 'overdue'].includes(b.stage) && b.balanceDueAt && `Balance due by ${formatDateTimeIST(b.balanceDueAt)}.`}
      </p>
      {b.refund && (
        <p className={`mt-1 text-sm font-semibold ${b.refund.state === 'failed' ? 'text-red-700' : 'text-gray-900'}`}>
          {REFUND[b.refund.state]}: {rupees(b.refund.amount)}{b.refund.problem && ` (${b.refund.problem})`}
        </p>
      )}
      {b.payUrl && (
        <button type="button" onClick={() => copyLink(b.payUrl!)} className="mt-2 text-xs font-semibold text-blue-700 underline underline-offset-2">Copy payment link</button>
      )}
      {b.decisions.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-l-2 border-gray-200 pl-3 text-xs text-gray-600">
          {b.decisions.map((d) => <li key={d.at}>{formatDateTimeIST(d.at)}: {DID[d.action]} by {d.by || 'staff'}{d.note && ` (${d.note})`}</li>)}
        </ul>
      )}
      <StaffBookingActions booking={b} />
    </li>
  );
}
