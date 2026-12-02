'use client';

import { useContext } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import AuthContext from '@/context/AuthContext';
import { errorMessage } from './api';
import { creditKeys, getOrderCredit, getProductCredit } from './credit';
import { EntryRow } from './SupplierCredit';

/** Supplier credit is seen by procurement, accounts and the admin only (the server's maySeeCredit). */
function useSeesCredit() {
  const user = useContext(AuthContext)?.user;
  if (user?.role === 'admin') return true;
  return user?.role === 'staff' && (user.staff?.team === 'procurement' || user.staff?.team === 'accounts');
}

/**
 * The supplier credit tied to one order or one product, newest first, 20 at a
 * time ("Show older" fetches the next cursor page). Nothing at all for people
 * who do not see supplier credit, and nothing when there is none.
 *   order #DD97FE16 → "Credit given to us +₹5,000 · G S Enterprises · Floor mat set"
 */
export function LinkedSupplierCredit({ orderId, productId }: { orderId?: string; productId?: string }) {
  const sees = useSeesCredit();
  const target = orderId ? { kind: 'order' as const, id: orderId } : productId ? { kind: 'product' as const, id: productId } : null;
  const q = useInfiniteQuery({
    queryKey: target ? creditKeys[target.kind](target.id) : creditKeys.all,
    queryFn: ({ pageParam }) => (target!.kind === 'order' ? getOrderCredit(target!.id, pageParam) : getProductCredit(target!.id, pageParam)),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
    enabled: sees && !!target,
  });
  if (!sees || !target || q.isPending) return null;
  const entries = q.data?.pages.flatMap((p) => p.entries) ?? [];
  if (q.isSuccess && !entries.length) return null;
  return (
    <section aria-label="Supplier credit" className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-gray-900">Supplier credit</h2>
      <p className="text-xs text-gray-500">
        {target.kind === 'order' ? 'Credit from suppliers about this order.' : 'Credit from suppliers that names this product.'} Only approved entries count.
      </p>
      {q.isError ? (
        <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{errorMessage(q.error, 'Could not load supplier credit.')}</p>
      ) : (
        <ul className="space-y-2">{entries.map((e) => <EntryRow key={e.id} e={e} showSupplier />)}</ul>
      )}
      {q.hasNextPage && (
        <button type="button" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show older'}
        </button>
      )}
    </section>
  );
}
