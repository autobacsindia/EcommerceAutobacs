'use client';

import { useTeamPoints } from '@/hooks/queries/useIncentives';
import { monthLabel, points } from '@/lib/incentives';

const errorText = (e: unknown) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || 'Could not load the team points.';

/**
 * Every active GTM member's points for the month, highest first, with the team
 * total. View only. The server sends names, roles and points and nothing else.
 */
export default function TeamPointsList({ month }: { month: string }) {
  const { data, isLoading, error } = useTeamPoints(month);
  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorText(error)}</p>;
  if (isLoading || !data) return <div aria-label="Loading team points" className="h-40 animate-pulse rounded-xl bg-gray-100" />;
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4" aria-labelledby="team-points">
      <h2 id="team-points" className="text-sm font-semibold text-gray-900">GTM team points, {monthLabel(month)}</h2>
      {data.people.length === 0 ? (
        <p className="mt-1 text-sm text-gray-500">No active GTM members.</p>
      ) : (
        <>
          <ol className="mt-2 divide-y divide-gray-100 text-sm">
            {data.people.map((p, i) => (
              <li key={i} className={`flex items-center justify-between gap-3 px-2 py-2 ${p.isMe ? 'rounded-lg bg-blue-50' : ''}`}>
                <span className="min-w-0">
                  <span className="block break-words font-medium text-gray-900">{p.name}{p.isMe && ' (you)'}</span>
                  <span className="block text-xs text-gray-500">{p.role}</span>
                </span>
                <span className="shrink-0 font-semibold text-gray-900">{points(p.points)} pts</span>
              </li>
            ))}
          </ol>
          <p className="mt-1 flex justify-between gap-3 border-t border-gray-200 px-2 pt-3 text-sm font-semibold text-gray-900">
            <span>Team total</span><span>{points(data.totalPoints)} pts</span>
          </p>
        </>
      )}
      <p className="mt-2 px-2 text-xs text-gray-500">
        Points after return and rating multipliers{data.status === 'open' ? '. They can still change until the month closes' : ''}. People who have left the team are not in this list.
      </p>
    </section>
  );
}
