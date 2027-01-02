'use client';

import { useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import EntityLink from '@/components/ui/EntityLink';
import AuthContext from '@/context/AuthContext';
import { creditQueueHref, viewerOf } from '@/lib/entityLinks';
import { money } from './api';
import { creditKeys, creditUses, getSupplierCredit } from './credit';

/** Enough to explain where it went; the supplier's Credit page has the rest. */
const SHOWN = 5;
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/**
 * Where "Use supplier credit" would be, when this supplier has none left: says so and
 * lists the payments that used it, so a missing tick is not read as a fault (owner,
 * 2027-01-02). Nothing for a supplier who never gave us credit, or for anyone who may
 * not see credit (they make no request either). Shows only: the server decides credit.
 */
export default function NoCreditLeft({ supplierId, name, currency }: { supplierId: string; name: string; currency: string }) {
  const maySee = Boolean(creditQueueHref(viewerOf(useContext(AuthContext)?.user)));
  const q = useQuery({
    queryKey: [...creditKeys.supplier(supplierId), 'used-up'],
    queryFn: () => getSupplierCredit(supplierId),
    staleTime: 0,
    enabled: maySee && Boolean(supplierId),
  });
  if (!maySee || !q.data) return null;
  const balance = (q.data.balances || []).find((b) => b.currency === currency);
  const waiting = balance && balance.pending > 0 ? balance.pendingText : '';
  const hadCredit = q.data.entries.some((e) => e.currency === currency && e.status === 'approved');
  if ((balance?.owed ?? 0) > 0 || (!hadCredit && !waiting)) return null;

  const uses = creditUses(q.data.entries, currency);
  const more = uses.length > SHOWN || Boolean(q.data.nextAfter);
  return (
    <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700" aria-label="No supplier credit left">
      <p><strong>No credit left</strong> with {name}{currency === 'INR' ? '' : ` in ${currency}`}. The credit option shows again when they owe us something.</p>
      {waiting && <p className="mt-1">{waiting} more is waiting for accounts. You can use it after they approve it.</p>}
      {uses.length > 0 && (
        <>
          <p className="mt-2 text-xs font-semibold text-gray-600">Payments that used the credit</p>
          <ul className="mt-1 space-y-0.5">
            {uses.slice(0, SHOWN).map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-x-2">
                <EntityLink type="payment" id={u.id} value={u.number} label="Payment number" copy={false} newTab />
                <span className="font-medium">{money(u.amount, currency)}</span>
                <span className="text-xs text-gray-500">{day(u.at)}</span>
              </li>
            ))}
          </ul>
          {more && <p className="mt-1 text-xs text-gray-500">Older ones are in Suppliers, under Credit.</p>}
        </>
      )}
    </div>
  );
}
