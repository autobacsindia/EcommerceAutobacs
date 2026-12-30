'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import CouponFollowUp from '../coupons/CouponFollowUp';
import { stageText } from '../coupons/couponLead';
import { errorMessage, rupees } from '../sales/types';
import { box, btn, input, type QrRegistration, type QrRegistrationPage, type QrSummary } from './types';

const STATUS: Record<QrRegistration['status'], { label: string; cls: string }> = {
  unused: { label: 'Not used yet', cls: 'border-blue-200 bg-blue-50 text-blue-800' },
  waiting: { label: 'Order placed, not paid', cls: 'border-amber-200 bg-amber-50 text-amber-800' },
  used: { label: 'Used, order paid', cls: 'border-green-200 bg-green-50 text-green-800' },
  returned: { label: 'Order cancelled or refunded', cls: 'border-red-200 bg-red-50 text-red-800' },
  expired: { label: 'Expired', cls: 'border-gray-200 bg-gray-100 text-gray-600' },
};
const SHOWS = [
  { value: 'to_follow_up', label: 'Not bought, nobody following up', empty: 'Nobody is waiting for a follow-up.' },
  { value: 'following', label: 'Being followed up', empty: 'Nobody is being followed up yet.' },
  { value: 'bought', label: 'Bought', empty: 'Nobody has bought yet.' },
  { value: '', label: 'Everyone', empty: 'Nobody has registered yet.' },
];
const n = (v: number) => v.toLocaleString('en-IN');

export function QrNumbers({ id }: { id: string }) {
  const q = useQuery({ queryKey: staffKeys.qrSummary(id), queryFn: () => apiClient.get<QrSummary>(`/staff/qr-campaigns/${id}/summary`) });
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the results.')}</p>;
  const { total: t, sources } = q.data;
  const rows = sources.filter((s) => s.scans || s.coupons);
  return (
    <section aria-label="Results" className={box}>
      <h2 className="text-lg font-semibold text-gray-900">Results</h2>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Visits" value={n(t.scans)} />
        <Tile label="Registered, coupon made" value={n(t.coupons)} />
        <Tile label="Paid orders" value={n(t.purchases)} note={t.purchases ? `${rupees(t.revenue)} in sales` : undefined} />
        <Tile label="Discount given" value={rupees(t.discount)} />
      </dl>
      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[30rem] text-left text-sm">
            <thead className="text-xs text-gray-500"><tr>{['Came from', 'Visits', 'Coupons', 'Paid orders', 'Sales', 'Discount'].map((h, i) => <th key={h} className={`py-2 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
            <tbody className="tabular-nums text-gray-900">
              {rows.map((s) => (
                <tr key={s.key} className="border-t border-gray-100">
                  <td className="py-2 font-medium">{s.label}</td>
                  {[n(s.scans), n(s.coupons), n(s.purchases), rupees(s.revenue), rupees(s.discount)].map((v, i) => <td key={i} className="py-2 text-right">{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">Visits count each time the QR, its link or the home page button is opened, so one person scanning twice is two visits. Refunded and cancelled orders are not counted as paid.</p>
    </section>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl bg-gray-50 p-3">
      <dt className="text-xs text-gray-600">{label}</dt>
      <dd className="mt-1 text-2xl font-bold text-gray-900">{value}</dd>
      {note && <dd className="text-xs text-gray-600">{note}</dd>}
    </div>
  );
}

export function QrPeople({ id, orderHref, followUps = false }: { id: string; orderHref: (id: string) => string; followUps?: boolean }) {
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(followUps ? 'to_follow_up' : '');
  const q = useInfiniteQuery({
    queryKey: staffKeys.qrRegistrations(id, search, show),
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (pageParam) p.set('cursor', pageParam);
      if (search) p.set('search', search);
      if (show) p.set('show', show);
      return apiClient.get<QrRegistrationPage>(`/staff/qr-campaigns/${id}/registrations${p.size ? `?${p}` : ''}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const people = q.data?.pages.flatMap((p) => p.registrations) ?? [];
  const canPick = followUps && !!q.data?.pages[0]?.canPick;
  return (
    <section aria-label="People" className={box}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-gray-900">People</h2>
        <form role="search" className="flex w-full gap-2 sm:w-80" onSubmit={(e) => { e.preventDefault(); setSearch(typed.trim()); }}>
          <input aria-label="Search people" type="search" className={input} value={typed} placeholder="Name, phone, email or code"
            onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setSearch(''); }} />
          <button type="submit" className={btn} aria-label="Search"><Search className="h-4 w-4" /></button>
        </form>
      </div>
      <div role="group" aria-label="Which people" className="mt-3 flex flex-wrap gap-2">
        {SHOWS.map((x) => (
          <button key={x.value} type="button" aria-pressed={show === x.value} onClick={() => setShow(x.value)}
            className={`min-h-10 rounded-full px-3 py-1.5 text-sm font-medium ${show === x.value ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
            {x.label}
          </button>
        ))}
      </div>
      {q.isLoading && <p className="mt-4 flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="mt-4 text-sm text-red-700">{errorMessage(q.error, 'Could not load the list.')}</p>}
      {q.isSuccess && !people.length && (
        <p className="mt-4 text-sm text-gray-500">
          {q.hasNextPage ? 'Nobody on this page. Press Show more to look further back.' : search ? 'Nobody matches that search.' : SHOWS.find((x) => x.value === show)?.empty}
        </p>
      )}
      <ul className="mt-4 divide-y divide-gray-100">
        {people.map((r) => {
          const s = STATUS[r.status];
          // Someone else is on it: their name and number to read, not a button to ring over them.
          const others = r.followUp?.state === 'held' && !r.followUp.mine;
          return (
            <li key={r.id} className="grid gap-x-6 gap-y-1 py-3 text-sm sm:grid-cols-[1.2fr_1fr_1.1fr]">
              <div className="min-w-0">
                <p className="font-semibold text-gray-900">{r.name}</p>
                <p className="text-gray-700">{others ? r.phone : <a className="hover:underline" href={`tel:+91${r.phone}`}>{r.phone}</a>}</p>
                <p className="break-all text-gray-700">{r.email}</p>
                {r.noMessages && <p className="text-xs font-medium text-red-700">Do not message: replied STOP on WhatsApp. Call only.</p>}
              </div>
              <div>
                <p className="font-mono font-semibold tracking-wide text-gray-900">{r.code}</p>
                <p className="text-xs text-gray-500">Made {formatDateTimeIST(r.createdAt)}</p>
                <p className="text-xs text-gray-500">{r.status === 'expired' ? 'Expired' : 'Valid until'} {formatDateTimeIST(r.expiresAt)}</p>
                <p className="text-xs text-gray-500">{r.campaign} · {r.sourceLabel}{r.promoOptIn ? ' · wants offers' : ''}</p>
              </div>
              <div>
                <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>
                {r.order && (
                  <p className="mt-1 text-gray-700">
                    <Link href={orderHref(r.order.id)} className="font-medium text-blue-700 hover:underline">{r.order.number}</Link>
                    {' '}· {rupees(r.order.total)}<br />{rupees(r.order.discount)} off · {formatDateTimeIST(r.order.createdAt)}
                  </p>
                )}
                {r.stage && !r.order && <p className="mt-1 text-xs text-gray-600">{stageText(r.stage)}</p>}
                {r.followUp && <CouponFollowUp key={show} path={`/staff/qr-campaigns/registrations/${r.id}/follow-up`} name={r.name} value={r.followUp} canPick={canPick} />}
              </div>
            </li>
          );
        })}
      </ul>
      {q.hasNextPage && <button type="button" className={`${btn} mt-3`} onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>{q.isFetchingNextPage ? 'Loading…' : 'Show more'}</button>}
    </section>
  );
}
