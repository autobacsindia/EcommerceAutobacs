'use client';

import { useState, type FormEvent } from 'react';
import { Loader2, Search } from 'lucide-react';
import { useClaimOrders, useDecideOrderClaim } from '@/hooks/queries/useOrderClaims';
import { errorText } from '@/lib/googleReviews';
import { pointsText, type ClaimOrderOption, type OrderClaim } from '@/lib/orderClaims';
import OrderSummary from './OrderSummary';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

function pointsLine(o: ClaimOrderOption): string {
  if (!o.estimate) return '';
  if (!o.estimate.paymentChecked) return 'No points yet: the payment records do not cover this order.';
  return o.estimate.points > 0 ? `Gives ${pointsText(o.estimate.points)}` : 'Gives no points under the current rules.';
}

/**
 * The marketing head or admin decides one claim: choose the real order, then approve,
 * or reject with a reason. Points are never typed, and nothing shows as done until the
 * server answers.
 */
export default function ClaimDecision({ claim, onDone }: { claim: OrderClaim; onDone: (message: string) => void }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const orders = useClaimOrders(claim.id, search);
  const decide = useDecideOrderClaim();
  const busy = decide.isPending;
  const list = orders.data ?? [];
  // One creditable order is the obvious choice; several need a person to pick.
  const open = list.filter((o) => !o.block);
  const pick = open.find((o) => o.id === chosen) ?? (open.length === 1 && list.length === 1 ? open[0] : null);

  const find = (e: FormEvent) => { e.preventDefault(); setChosen(null); setError(''); setSearch(text.trim()); };

  async function run(d: { orderId: string } | { reason: string }) {
    setError('');
    try {
      const c = await decide.mutateAsync({ id: claim.id, ...d });
      onDone('orderId' in d
        ? `Approved. ${c.order?.orderNumber ?? 'The order'} is credited to ${c.submittedBy.name}${c.points === null ? '' : ` with ${pointsText(c.points)}`}.`
        : `Rejected. ${c.submittedBy.name} will see the reason.`);
    } catch (e) { setError(errorText(e, 'Could not save. Please try again.')); void orders.refetch(); }
  }

  return (
    <div className="space-y-3 border-t border-gray-100 pt-3">
      <form onSubmit={find} className="flex gap-2">
        <input className={input} value={text} maxLength={60} onChange={(e) => setText(e.target.value)} aria-label="Search by order ID or phone" placeholder="Another order ID or phone" />
        <button type="submit" disabled={busy || !text.trim()} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50">
          <Search className="h-4 w-4" aria-hidden /> Search
        </button>
      </form>

      <div aria-live="polite" className="space-y-2">
        {orders.isPending ? (
          <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Looking for the order…</p>
        ) : orders.error ? (
          <p role="alert" className="text-sm text-red-700">{errorText(orders.error, 'Could not look for the order. Please try again.')}</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-gray-600">{search ? 'No order found for that. Check the order ID or phone.' : 'No order is linked yet. Search for it above; points need a real order.'}</p>
        ) : list.map((o) => (
          <label key={o.id} className={`flex items-start gap-3 rounded-lg border p-3 ${pick?.id === o.id ? 'border-blue-500 bg-blue-50/40' : 'border-gray-200'} ${o.block ? '' : 'cursor-pointer'}`}>
            <input type="radio" name={`order-${claim.id}`} className="mt-1" checked={pick?.id === o.id} disabled={!!o.block || busy} onChange={() => setChosen(o.id)} aria-label={`Order ${o.orderNumber}`} />
            <OrderSummary order={o} link>
              {o.phoneMatches && <p className="mt-1 text-xs text-green-700">Same phone number as the claim</p>}
              {o.block
                ? <p className="mt-1 text-sm text-amber-800">{o.block.text}</p>
                : <p className="mt-1 font-medium text-gray-900">{pointsLine(o)}</p>}
            </OrderSummary>
          </label>
        ))}
      </div>

      {rejecting ? (
        <div className="space-y-2">
          <label className="block text-sm font-medium text-gray-800">Why is it rejected? The salesperson sees this.
            <textarea className={`${input} mt-1 font-normal`} rows={2} maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => run({ reason: reason.trim() })} disabled={busy || reason.trim().length < 3}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Reject
            </button>
            <button type="button" onClick={() => setRejecting(false)} disabled={busy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50">Back</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => pick && run({ orderId: pick.id })} disabled={busy || !pick}
            className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Approve{pick ? ` for ${pick.orderNumber}` : ''}
          </button>
          <button type="button" onClick={() => { setRejecting(true); setError(''); }} disabled={busy} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">Reject</button>
        </div>
      )}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
