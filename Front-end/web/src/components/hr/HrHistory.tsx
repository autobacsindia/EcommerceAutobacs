'use client';

import Link from 'next/link';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import type { HrHistoryItem } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { useHrList } from './useHrList';
import { HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrCard } from './HrStates';

const WHEN = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function Row({ item, showPerson }: { item: HrHistoryItem; showPerson: boolean }) {
  return (
    <li className="px-4 py-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 font-semibold text-gray-900">
          {item.text}
          {showPerson && item.employee && (
            <> · <Link href={`/hr/employees/${item.employee.id}`} className="font-normal text-blue-700 hover:underline">{item.employee.name}</Link></>
          )}
        </p>
        <time dateTime={item.at} className="text-xs text-gray-500">{WHEN.format(new Date(item.at))}</time>
      </div>
      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-600">
        {item.actorName === 'system' ? 'Done automatically' : <>By {item.actorName}{item.actorRole && <StatusChip tone="muted">{item.actorRole}</StatusChip>}</>}
      </p>
      {item.changes.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-gray-700 [overflow-wrap:anywhere]">
          {item.changes.map((c, i) => <li key={`${i}-${c}`}>{c}</li>)}
        </ul>
      )}
      {item.reason && <p className="mt-1 text-xs text-gray-600 [overflow-wrap:anywhere]">Reason: {item.reason}</p>}
    </li>
  );
}

/** Who changed what, newest first: everyone's, or one employee's. The server words it and decides who may read it. */
export function HrHistoryList({ employeeId }: { employeeId?: string }) {
  const list = useHrList<HrHistoryItem>(hrKeys.history(employeeId), (cursor) => hrApi.history(employeeId, cursor));
  if (list.isPending) return <HrLoading />;
  if (list.isError && !list.rows.length) return <HrErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.rows.length) return <HrEmpty title="No changes yet" />;
  return (
    <>
      <ul className="divide-y divide-gray-100">{list.rows.map((item) => <Row key={item.id} item={item} showPerson={!employeeId} />)}</ul>
      <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
    </>
  );
}

export default function HrHistory() {
  return (
    <div className="max-w-4xl">
      <HrPageHeader title="HR history" sub="Every change in HR: who made it and when. Nobody can edit or delete this list. Salary amounts are not shown here." />
      <div className={hrCard}><HrHistoryList /></div>
    </div>
  );
}
