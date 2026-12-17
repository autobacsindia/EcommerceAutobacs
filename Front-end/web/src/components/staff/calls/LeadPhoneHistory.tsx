'use client';

import Link from 'next/link';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { rupees } from '@/components/staff/sales/types';
import { STATUS_TEXT, STATUS_TONE, talkTime, whoLine, type LeadPhoneHistory as History } from './callTypes';

/** A lead's phone calls to the business number and the orders on that phone. */
export default function LeadPhoneHistory({ history }: { history: History }) {
  if (!history.calls.length && !history.orders.length) return null;
  return (
    <div className="mb-3 space-y-2 rounded-lg border border-gray-200 bg-white p-3 text-sm">
      {history.calls.length > 0 && (
        <div>
          <p className="font-medium text-gray-900">Phone calls</p>
          <ul className="mt-1 space-y-1">
            {history.calls.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 text-gray-700">
                <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[c.status]}`}>{STATUS_TEXT[c.status]}</span>
                <span>{formatDateTimeIST(c.startedAt)}</span>
                {whoLine(c) && <span className="text-gray-500">· {whoLine(c)}</span>}
                {talkTime(c.durationSec) && <span className="text-gray-500">· {talkTime(c.durationSec)}</span>}
                {c.callback.needed && <span className="text-xs font-medium text-red-700">· to call back</span>}
              </li>
            ))}
          </ul>
          <Link href="/team/calls" className="mt-1 inline-block text-xs font-medium text-emerald-700 underline">Open Calls</Link>
        </div>
      )}
      {history.orders.length > 0 && (
        <div>
          <p className="font-medium text-gray-900">Orders on this phone</p>
          <ul className="mt-1 space-y-1 text-gray-700">
            {history.orders.map((o) => (
              <li key={o.id}>
                {o.ref} · {formatDateIST(o.createdAt)} · {o.status}{o.total != null ? ` · ${rupees(o.total)}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
