'use client';

import { useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Search } from 'lucide-react';
import { useMatchOrder, useSubmitOrderClaim } from '@/hooks/queries/useOrderClaims';
import { errorText } from '@/lib/googleReviews';
import { EMPTY_CLAIM, isEmptyClaim, newClaimId, type ClaimForm as Form, type ClaimMatch } from '@/lib/orderClaims';
import OrderSummary from './OrderSummary';

const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

/**
 * A seller's claim. Every field is optional. "Find the order" shows the real order for
 * the typed ID or phone; no match never blocks sending. "Sent" shows only after the
 * server saved it, and a failed send keeps everything typed.
 */
export default function ClaimForm() {
  const [f, setF] = useState<Form>(EMPTY_CLAIM);
  const [claimId, setClaimId] = useState(newClaimId);
  const [found, setFound] = useState<ClaimMatch | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const match = useMatchOrder();
  const send = useSubmitOrderClaim();
  const busy = send.isPending;

  const set = (patch: Partial<Form>) => {
    setF((x) => ({ ...x, ...patch }));
    setError(''); setSent('');
    // A different ID or phone names a different order: what was found no longer counts.
    if ('orderRef' in patch || 'customerPhone' in patch) { setFound(null); setPicked(null); }
  };

  async function find() {
    setError('');
    try {
      const m = await match.mutateAsync({ orderRef: f.orderRef, phone: f.customerPhone });
      setFound(m);
      setPicked(m.orders.length === 1 && m.orders[0].block?.code !== 'yours' ? m.orders[0].id : null);
    } catch (e) { setError(errorText(e, 'Could not look for the order. You can still send the claim.')); }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (isEmptyClaim(f)) { setError('Fill in at least one detail.'); return; }
    setError('');
    try {
      const claim = await send.mutateAsync({ ...f, claimId, ...(picked ? { orderId: picked } : {}) });
      setSent(claim.order
        ? `Sent for order ${claim.order.orderNumber}. The marketing head will check it.`
        : 'Sent without an order. The marketing head will look for it.');
      setF(EMPTY_CLAIM); setClaimId(newClaimId()); setFound(null); setPicked(null);
    } catch (err) { setError(errorText(err, 'Could not send. Please try again.')); }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-xl border border-gray-200 bg-white p-4" aria-label="Claim a website order">
      <p className="text-sm text-gray-600">Fill in what you know. Nothing is a must, but an order ID or phone number helps us find the order.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-gray-800">Order ID
          <input className={input} value={f.orderRef} maxLength={60} placeholder="AB-1A2B3C4D" autoComplete="off" onChange={(e) => set({ orderRef: e.target.value })} />
        </label>
        <label className="block text-sm font-medium text-gray-800">Customer phone
          <input className={input} type="tel" value={f.customerPhone} maxLength={20} autoComplete="off" onChange={(e) => set({ customerPhone: e.target.value })} />
        </label>
        <label className="block text-sm font-medium text-gray-800">Customer name
          <input className={input} value={f.customerName} maxLength={100} autoComplete="off" onChange={(e) => set({ customerName: e.target.value })} />
        </label>
        <label className="block text-sm font-medium text-gray-800">Customer email
          <input className={input} type="email" value={f.customerEmail} maxLength={200} autoComplete="off" onChange={(e) => set({ customerEmail: e.target.value })} />
        </label>
      </div>

      <div className="space-y-2">
        <button type="button" onClick={find} disabled={busy || match.isPending || (!f.orderRef.trim() && !f.customerPhone.trim())}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50">
          {match.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} Find the order
        </button>
        <div aria-live="polite" className="space-y-2">
          {found && found.orders.length === 0 && <p className="text-sm text-gray-600">No order found. You can still send the claim.</p>}
          {found?.orders.map((o) => {
            const mine = o.block?.code === 'yours';
            return (
              <label key={o.id} className={`flex items-start gap-3 rounded-lg border p-3 ${picked === o.id ? 'border-blue-500 bg-blue-50/40' : 'border-gray-200'} ${mine ? 'opacity-70' : 'cursor-pointer'}`}>
                <input type="radio" name="claim-order" className="mt-1" checked={picked === o.id} disabled={mine || busy} onChange={() => setPicked(o.id)} aria-label={`Order ${o.orderNumber}`} />
                <OrderSummary order={o}>
                  {o.block && <p className="mt-1 text-xs text-amber-800">{mine ? 'This order is already credited to you.' : o.block.text}</p>}
                </OrderSummary>
              </label>
            );
          })}
        </div>
      </div>

      <label className="block text-sm font-medium text-gray-800">Note
        <textarea className={input} rows={2} value={f.note} maxLength={1000} placeholder="How you helped the customer" onChange={(e) => set({ note: e.target.value })} />
      </label>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {sent && <p role="status" className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />{sent}</p>}
      <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Send for approval
      </button>
    </form>
  );
}
