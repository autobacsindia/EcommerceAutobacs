'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { errorMessage, rupees } from './api';
import { GroupDetail } from './SupplierPayQueue';
import { courierKeys, getCourierPayGroup, listCourierPayGroups } from './couriers';

/**
 * The admin's "Courier partners — to pay": one row per courier partner with the total
 * accounts has approved. Open one, tick what to pay, record ONE transfer — every ticked
 * payment is marked paid with that transaction. Kept apart from supplier payments;
 * the server refuses a mix, recomputes the total and records a double click once.
 */
export default function CourierPayQueue({ canPay }: { canPay: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: courierKeys.groups(), queryFn: listCourierPayGroups, refetchInterval: 60_000 });
  if (open) {
    return (
      <GroupDetail id={open} canPay={canPay} onBack={() => setOpen(null)} load={getCourierPayGroup}
        queryKey={courierKeys.group(open)} backLabel="All courier partners" noun="courier partner" />
    );
  }
  const groups = q.data?.groups ?? [];
  return (
    <div className="space-y-3">
      {q.data?.summary && groups.length > 0 && (
        <p className="text-sm text-gray-700">
          {groups.length} courier partner{groups.length === 1 ? '' : 's'} · <strong>{rupees(q.data.summary.total)}</strong> to pay
          {!!q.data.summary.onHoldTotal && <span className="ml-2 text-xs font-semibold text-orange-800">+ {rupees(q.data.summary.onHoldTotal)} on hold (not counted)</span>}
        </p>
      )}
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load courier payments.')}</p>}
      {q.isSuccess && groups.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">No approved courier payments to pay.</p>
      )}
      {q.data?.truncated && <p className="text-xs text-amber-700">Showing the oldest 500 courier payments — pay some to see the rest.</p>}
      <ul className="space-y-2">
        {groups.map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => setOpen(g.id)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-4 text-left hover:border-blue-300 hover:bg-blue-50/40">
              <span className="min-w-0">
                <span className="block font-semibold text-gray-900">{g.name}</span>
                <span className="block text-sm text-gray-600">{g.destination}</span>
                {!g.oneTransfer && g.total > 0 && <span className="mt-1 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" /> Different pay details on some payments — they are paid separately</span>}
                {g.bankNotice && <span className="mt-1 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" /> Bank details changed recently</span>}
              </span>
              <span className="text-right">
                <span className="block text-lg font-bold text-gray-900">{rupees(g.total)}<span className="sr-only"> to pay</span></span>
                <span className="block text-xs text-gray-500">{g.count - g.onHold} to pay</span>
                {g.onHold > 0 && <span className="mt-1 inline-flex rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">{g.onHold} on hold · {rupees(g.onHoldTotal)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
