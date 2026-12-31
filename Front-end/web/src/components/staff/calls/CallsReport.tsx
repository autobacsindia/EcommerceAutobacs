'use client';

/** Customers' calls for the period picked on the Sales team report (admin and GTM head). */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { talkTime } from './callTypes';

export type CallsReportData = {
  totals: {
    calls: number; answered: number; missed: number; answeredPercent: number | null;
    stillWaiting: number; calledBackInTime: number; calledBackLate: number;
  };
  missedByHour: { hour: number; calls: number }[];
  people: { id: string | null; name: string; answered: number; talkSec: number; calledBack: number; noAnswer: number }[];
};

const clock = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;

/** "Most missed around 11 am (4 calls)", or ''. */
export function busiestMissedHour(hours: CallsReportData['missedByHour']): string {
  const top = [...hours].sort((a, b) => b.calls - a.calls)[0];
  return top ? `Most missed around ${clock(top.hour)} (${top.calls} ${top.calls === 1 ? 'call' : 'calls'})` : '';
}

export default function CallsReport({ from, to }: { from: string; to: string }) {
  const report = useQuery({
    queryKey: staffKeys.callReport(from, to),
    queryFn: () => apiClient.get<CallsReportData>(`/staff/calls/report?${new URLSearchParams({ from, to })}`),
    placeholderData: keepPreviousData,
  });
  const d = report.data;
  return (
    <section aria-label="Customer calls" className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <h2 className="text-lg font-semibold text-gray-900">Customer calls</h2>
      {report.isError && <p role="alert" className="mt-2 text-sm text-red-700">{errorMessage(report.error, 'Could not load the calls.')}</p>}
      {report.isPending && <p className="mt-2 text-sm text-gray-500">Loading…</p>}
      {d && d.totals.calls === 0 && <p className="mt-2 text-sm text-gray-500">No customer calls in this period.</p>}
      {d && d.totals.calls > 0 && (
        <>
          <p className="mt-1 text-sm text-gray-700">
            {d.totals.calls} calls: {d.totals.answered} answered ({d.totals.answeredPercent}%), {d.totals.missed} missed.
            {' '}{d.totals.calledBackInTime} called back in time, {d.totals.calledBackLate} late, {d.totals.stillWaiting} still waiting.
            {' '}{busiestMissedHour(d.missedByHour)}
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs text-gray-600">
                  {['Name', 'Answered', 'Average talk', 'Called back, spoke', 'Called back, no answer'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {d.people.map((p) => (
                  <tr key={p.id ?? 'unknown'} className="border-b border-gray-100">
                    <td className="py-2 pr-3 font-medium text-gray-900">{p.name}</td>
                    <td className="py-2 pr-3">{p.answered}</td>
                    <td className="py-2 pr-3">{p.answered ? talkTime(Math.round(p.talkSec / p.answered)) || '0' : ''}</td>
                    <td className="py-2 pr-3">{p.calledBack}</td>
                    <td className="py-2 pr-3">{p.noAnswer}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="mt-3 text-xs text-gray-500">Call backs are what each person marked on the Calls page, because they ring from their own phones.</p>
    </section>
  );
}
