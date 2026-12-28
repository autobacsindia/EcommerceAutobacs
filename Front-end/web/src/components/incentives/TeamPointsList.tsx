'use client';

import { useTeamPoints } from '@/hooks/queries/useIncentives';
import { monthLabel, points, salesText } from '@/lib/incentives';
import LevelBadge from './LevelBadge';

const errorText = (e: unknown) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || 'Could not load the team points.';

/**
 * Every active GTM member's points, level and sales for the month, highest points first,
 * with the team total. View only. The server sends these and nothing else: no customers,
 * no orders, no incentive in rupees.
 */
export default function TeamPointsList({ month }: { month: string }) {
  const { data, isLoading, error } = useTeamPoints(month);
  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorText(error)}</p>;
  if (isLoading || !data) return <div aria-label="Loading team points" className="h-40 animate-pulse rounded-xl bg-gray-100" />;
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4" aria-labelledby="team-points">
      <h2 id="team-points" className="text-sm font-semibold text-gray-900">GTM team points and sales, {monthLabel(month)}</h2>
      {data.people.length === 0 ? (
        <p className="mt-1 text-sm text-gray-500">No active GTM members.</p>
      ) : (
        <>
          <ol className="mt-2 divide-y divide-gray-100 text-sm">
            {data.people.map((p, i) => (
              <li key={i} className={`flex items-center justify-between gap-3 px-2 py-2 ${p.isMe ? 'rounded-lg bg-blue-50' : ''}`}>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 break-words font-medium text-gray-900">{p.name}{p.isMe && ' (you)'}{p.level && <LevelBadge level={p.level} />}</span>
                  <span className="block text-xs text-gray-500">{p.role}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold text-gray-900">{points(p.points)} pts</span>
                  {p.sales !== undefined && <span className="block text-xs text-gray-600">{salesText(p.sales, p.salesValue ?? 0)}</span>}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-1 flex justify-between gap-3 border-t border-gray-200 px-2 pt-3 text-sm font-semibold text-gray-900">
            <span>Team total</span>
            <span className="text-right">
              <span className="block">{points(data.totalPoints)} pts</span>
              {data.totalSales !== undefined && <span className="block text-xs">{salesText(data.totalSales, data.totalSalesValue ?? 0)}</span>}
            </span>
          </p>
        </>
      )}
      <p className="mt-2 px-2 text-xs text-gray-500">
        Points after return and rating multipliers{data.status === 'open' ? '. They can still change until the month closes' : ''}. People who have left the team are not in this list. Sales are paid orders, counted on the day the payment was confirmed.
      </p>
    </section>
  );
}
