'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { useMyIncentives } from '@/hooks/queries/useIncentives';
import { currentMonthIST, points, rupees, type MyMonth } from '@/lib/incentives';
import { COUNT_RULE, type MyDay } from '@/components/staff/salesActivity/salesActivity';

/**
 * The parts of the Sales playbook the admin can change: the daily targets and the
 * Roav Points rules. Read from the same endpoints as the target card and My Roav
 * Points, so the playbook cannot show an old number. The rest of the page never
 * depends on these: a failed read shows a line here and nothing else breaks.
 */
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
      <h3 className="text-base font-semibold text-gray-900">{title}</h3>
      {children}
    </div>
  );
}
const Loading = ({ label }: { label: string }) => <div aria-label={label} className="mt-2 h-24 animate-pulse rounded-lg bg-gray-100" />;
const Failed = ({ text }: { text: string }) => <p role="alert" className="mt-2 text-red-700">{text}</p>;

export function DailyTargets() {
  const q = useQuery({
    queryKey: staffKeys.salesActivityMe(),
    queryFn: () => apiClient.get<MyDay>('/staff/sales-activity/me'),
    staleTime: 60_000,
  });
  return (
    <Card title="Your daily target">
      {q.isError ? <Failed text="Could not load today's target. Open Follow-ups to see it." />
        : !q.data ? <Loading label="Loading daily target" />
          : (
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><b>{q.data.target}</b> follow-ups a day</li>
              <li><b>{q.data.takenTarget}</b> new leads a day</li>
              <li>{COUNT_RULE}</li>
            </ul>
          )}
      <Link href="/team/follow-ups" className="mt-3 inline-block font-medium text-blue-700 hover:underline">See today&apos;s count</Link>
    </Card>
  );
}

/** "Up to 5% off keeps 85%" for each discount step, from the live rules. */
export function discountLines(steps: MyMonth['policy']['discountKeep']): string[] {
  return (steps ?? []).map((s, i, all) => {
    const keep = `${Math.round(s.keep * 100)}% of the points`;
    if (s.maxPercent === 0) return `No discount: ${keep}`;
    if (s.maxPercent == null) return `Above ${all[i - 1]?.maxPercent ?? 0}% discount: ${keep}`;
    return `Up to ${s.maxPercent}% discount: ${keep}`;
  });
}

export function PointsRules() {
  const { data, error } = useMyIncentives(currentMonthIST());
  const policy = data?.policy;
  return (
    <Card title="How Roav Points work">
      {error ? <Failed text="Could not load the points rules. Open My Roav Points to see them." />
        : !data || !policy ? <Loading label="Loading points rules" />
          : (
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>Points come only after the payment is verified. Accounts must confirm a bank transfer first.</li>
              <li>Each paid order from {rupees(policy.perOrderBonusMinValue)} before GST gives {points(policy.perOrderBonus)} bonus points.</li>
              {policy.discountKeep && (
                <li>
                  A bigger discount leaves fewer points:
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">{discountLines(policy.discountKeep).map((l) => <li key={l}>{l}</li>)}</ul>
                </li>
              )}
              {policy.returnWindowDays ? <li>If a return is raised within {policy.returnWindowDays} days of payment and refunded, its points are taken back.</li> : null}
              <li>If a product is changed to a cheaper one, the points on the money sent back to the customer are taken back.</li>
              <li>If more than {policy.returnRateThresholdPercent}% of your month&apos;s orders come back, the month&apos;s points are multiplied by {policy.returnPenaltyMultiplier}.</li>
              <li>
                With {policy.rating.minCount} or more customer ratings: an average of {policy.rating.highAvg} stars or more multiplies the points by {policy.rating.highMultiplier}, below {policy.rating.lowAvg} by {policy.rating.lowMultiplier}.
              </li>
              {data.slabs[0] && <li>The incentive starts at {points(data.slabs[0].minPoints)} points in a month.</li>}
            </ul>
          )}
      <Link href="/team/roav-points" className="mt-3 inline-block font-medium text-blue-700 hover:underline">My Roav Points</Link>
    </Card>
  );
}
