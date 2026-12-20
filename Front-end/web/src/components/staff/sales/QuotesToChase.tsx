'use client';

import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { PhoneCall } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST } from '@/lib/datetime';
import { errorMessage, rupees, type QuoteChasePage } from './types';

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * "Quotes to chase": open quotations the customer has had for a while with
 * nothing done on them — longest-untouched first. A seller sees their own; the
 * GTM head sees the team's. The server decides what belongs here (open, still
 * valid, not on hold, no discount waiting on the head, untouched for
 * `chaseAfterDays`); this only shows it. Shows nothing when there is nothing to
 * chase, so it never gets in the way.
 */
export default function QuotesToChase() {
  const q = useInfiniteQuery({
    queryKey: staffKeys.quotationChase(),
    queryFn: ({ pageParam }) => apiClient.get<QuoteChasePage>(
      `/staff/sales/quotations-to-chase${pageParam ? `?${new URLSearchParams({ cursor: pageParam })}` : ''}`,
    ),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });

  if (q.isError) {
    return <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load quotes to chase.')}</p>;
  }
  const rows = q.data?.pages.flatMap((p) => p.quotes) ?? [];
  if (q.isPending || rows.length === 0) return null;
  const first = q.data.pages[0];
  const team = first.scope === 'team';
  const count = first.summary?.count ?? rows.length;

  return (
    <section aria-labelledby="quotes-to-chase" className="mb-6 rounded-xl border border-orange-200 bg-orange-50 p-4">
      <h2 id="quotes-to-chase" className="flex items-center gap-2 text-base font-semibold text-orange-900">
        <PhoneCall className="h-4 w-4" aria-hidden /> Quotes to chase ({count}{first.summary?.capped ? '+' : ''})
      </h2>
      <p className="mb-3 text-xs text-orange-800">
        Open quotations with nothing done for {days(first.chaseAfterDays)} or more{team ? ' — the whole team' : ''}. Oldest first. Call the customer, then edit, hold, accept or cancel.
      </p>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/team/sales/quotations/${r.id}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-orange-200 bg-white p-3 hover:border-orange-400">
              <span className="font-semibold text-gray-900">{r.number}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-gray-700">{r.customer.name}</span>
              {team && r.salesPerson && <span className="text-xs text-gray-500">{r.salesPerson}</span>}
              <span className="text-sm font-semibold text-gray-900">{rupees(r.totalAmount)}</span>
              <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-800">Sent {days(r.daysSinceSent)} ago</span>
              <span className="w-full text-xs text-gray-500">
                Nothing done for {days(r.daysIdle)} · valid until {formatDateIST(r.validUntil)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="mt-2 w-full rounded-lg border border-orange-300 bg-white py-2 text-sm font-medium text-orange-900 hover:bg-orange-100 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </section>
  );
}
