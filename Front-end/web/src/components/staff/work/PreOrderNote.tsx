import { formatDateTimeIST, formatLongDateIST } from '@/lib/datetime';
import type { WorkRow } from './types';

/** A pre-order, for the teams: when they may buy, for which vehicle, and that it cannot go out unpaid. */
export default function PreOrderNote({ preOrder: p }: { preOrder: WorkRow['preOrder'] }) {
  if (!p) return null;
  return (
    <div role="note" className="space-y-1 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
      <p className="font-semibold">Pre-order {p.bookingId}</p>
      {p.doNotBuyUntil && <p>Do not buy before {formatDateTimeIST(p.doNotBuyUntil)}. The customer can still cancel for a full refund.</p>}
      {!p.balancePaid && <p>Only the 50% token is paid. It cannot be dispatched until the balance is paid.</p>}
      <p>Vehicle: {p.vehicle}. Changes: {p.modifications}</p>
      {p.dispatchBy && <p>Dispatch by {formatLongDateIST(p.dispatchBy)}.</p>}
    </div>
  );
}
