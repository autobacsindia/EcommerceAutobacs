'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, HandCoins, PartyPopper } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST } from '@/lib/datetime';
import { monthLabel, salesText, wholeRupees } from '@/lib/incentives';
import type { SalesMonth } from './salesActivity';

/**
 * GTM dashboard: "no sale closed in 3 working days", and in the last 10 days of the month
 * the team's target, sold and left (owner, 2026-12-28). Every figure comes from the server.
 * Shows nothing the rest of the time, and nothing when the figures cannot be read.
 */
export default function SalesMonthCard() {
  const { data: m } = useQuery({
    queryKey: staffKeys.salesMonth(),
    queryFn: () => apiClient.get<SalesMonth>('/staff/sales-activity/month'),
    refetchInterval: 5 * 60_000,
  });
  if (!m || (!m.countdown && !m.noSale)) return null;
  const month = monthLabel(m.month).split(' ')[0];
  const percent = m.target > 0 ? Math.min(100, Math.floor((m.done / m.target) * 100)) : 0;
  return (
    <div className="space-y-3">
      {m.noSale && (
        <section aria-label="No sale lately" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="flex items-center gap-2 font-semibold text-amber-950"><HandCoins className="h-5 w-5 shrink-0" aria-hidden /> No sale closed in {m.noSale.days} working days</p>
          <p className="mt-1 text-sm text-amber-950">
            {m.noSale.lastSaleAt && `Your last sale was paid on ${formatDateIST(m.noSale.lastSaleAt)}. `}Pick your most likely customer and try to close one today.
          </p>
          <Link href="/team/sales/quotations" className="mt-2 inline-block text-sm font-semibold text-amber-950 underline">Open my quotations</Link>
        </section>
      )}
      {m.countdown && (
        <section aria-label="Month end" className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <p className="flex items-center gap-2 text-lg font-bold text-gray-900">
            {m.reached ? <PartyPopper className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden /> : <CalendarClock className="h-5 w-5 shrink-0 text-red-600" aria-hidden />}
            {m.reached ? `The team reached ${wholeRupees(m.target)}` : m.daysLeft === 1 ? `Last day of ${month}` : `${m.daysLeft} days left in ${month}`}
          </p>
          <div role="progressbar" aria-label="GTM team target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-3 h-3 overflow-hidden rounded-full bg-gray-100">
            <div className={`h-full rounded-full ${m.reached ? 'bg-emerald-600' : 'bg-red-600'}`} style={{ width: `${percent}%` }} />
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
            <div><dt className="text-gray-500">Team target</dt><dd className="font-semibold text-gray-900">{wholeRupees(m.target)}</dd></div>
            <div><dt className="text-gray-500">Team sold</dt><dd className="font-semibold text-gray-900">{wholeRupees(m.done)}</dd></div>
            <div><dt className="text-gray-500">Left</dt><dd className="font-semibold text-gray-900">{wholeRupees(m.left)}</dd></div>
          </dl>
          {m.me && <p className="mt-3 border-t border-gray-100 pt-3 text-sm text-gray-700">Your own: {salesText(m.me.sales, m.me.value)}</p>}
        </section>
      )}
    </div>
  );
}
