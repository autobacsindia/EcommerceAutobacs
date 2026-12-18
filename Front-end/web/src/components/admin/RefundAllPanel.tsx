'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import type { Cancellation } from './OrderCancellations';
import CheckRazorpayButton from './CheckRazorpayButton';
import { formatLongDateIST } from '@/lib/datetime';
import TransferToOrderDialog from './TransferToOrderDialog';

/**
 * Admin — the ONE Refund button for an order whose lines were cancelled individually.
 *
 * Sends every refund the order still owes in one press (POST /orders/:id/refund-all).
 * The server does all the work through the per-line refund path, whose atomic claim is
 * what stops a double-click or two admins paying twice; this component only shows the
 * server's figures and asks it to act.
 *
 * ⚠️ Every rupee here is the server's `productValuePaise`, summed for display. Nothing is
 * priced on the client — list price × quantity is not what a discounted order paid.
 */

interface Props {
  orderId: string;
  paymentStatus?: string;
  customerName?: string;
  /** Bumped by the page whenever the order changed, so the figures re-read. */
  refreshKey?: number;
  onChanged?: () => void;
}

interface RefundAllResponse {
  message?: string;
  refundedRupees?: number;
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What a cancellation is still worth as a refund: its value less any money moved to another order. */
const owedPaise = (c: Cancellation) =>
  Math.max(0, (c.refund?.productValuePaise || 0) - (c.refund?.transferredPaise || 0));

const sumPaise = (list: Cancellation[]) => list.reduce((n, c) => n + owedPaise(c), 0);

/** For refunds already sent: what actually went back, falling back to the owed value. */
const sumSentPaise = (list: Cancellation[]) =>
  list.reduce((n, c) => n + ((c.refund?.amountPaise || 0) > 0 ? (c.refund?.amountPaise || 0) : owedPaise(c)), 0);

export default function RefundAllPanel({ orderId, paymentStatus, customerName, refreshKey = 0, onChanged }: Props) {
  const [cancellations, setCancellations] = useState<Cancellation[]>([]);
  const [repairNeeded, setRepairNeeded] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get<{ cancellations?: Cancellation[]; refundRepairNeeded?: boolean }>(
        API_ENDPOINTS.ORDER_CANCELLATIONS(orderId));
      setCancellations(res.cancellations || []);
      setRepairNeeded(Boolean(res.refundRepairNeeded));
    } catch {
      /* the per-line panel below still works; this one just stays hidden */
    } finally {
      setLoaded(true);
    }
  }, [orderId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (!loaded || !cancellations.length) return null;

  const due = cancellations.filter((c) => (c.refund?.status === 'pending' || c.refund?.status === 'failed') && owedPaise(c) > 0);
  const settling = cancellations.filter((c) => c.refund?.status === 'processing');
  const done = cancellations.filter((c) => c.refund?.status === 'completed');
  const failed = due.filter((c) => c.refund?.status === 'failed');
  const duePaise = sumPaise(due);
  const canRefund = paymentStatus === 'paid' && (due.length > 0 || repairNeeded);
  // Money moved to other orders instead of refunded ("Transfer to another order").
  const movedPaise = cancellations.reduce((n, c) => n + (c.refund?.transferredPaise || 0), 0);

  // Nothing was ever owed (unpaid order) — no panel.
  if (!canRefund && !settling.length && !done.length && !movedPaise) return null;

  const handleRefundAll = async () => {
    const amount = duePaise > 0 ? rupees(duePaise) : 'the amount due';
    const extra = repairNeeded ? ' (plus the items cancelled with the order that have no refund record yet)' : '';
    if (!window.confirm(`Refund ${amount}${extra} to ${customerName || 'the customer'} via Razorpay? This cannot be undone.`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.post<RefundAllResponse>(API_ENDPOINTS.REFUND_ALL(orderId), {});
      toast.success(res.message || 'Refund sent.');
    } catch (err: any) {
      // A partial failure: whatever succeeded stays refunded; pressing again retries only
      // the failed part. The server's message says exactly that.
      toast.error(err?.message || 'Refund failed. Press Refund again to retry.', { duration: 10000 });
    } finally {
      setBusy(false);
      await load();
      onChanged?.();
    }
  };

  return (
    <div className="mt-4 p-4 border border-gray-200 rounded-md" data-testid="refund-all-panel">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-gray-900">Refund</h3>
        {canRefund ? (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800">Refund due</span>
        ) : settling.length ? (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800">Refunding…</span>
        ) : !done.length ? (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">Moved to another order</span>
        ) : (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">Refunded ✓</span>
        )}
      </div>

      <ul className="text-sm text-gray-600 mb-3 space-y-0.5">
        {duePaise > 0 && <li>Still to refund: <span className="font-medium">{rupees(duePaise)}</span></li>}
        {repairNeeded && (
          <li className="text-amber-800">
            Some items were cancelled with the order but have no refund record yet. Refund records and sends them too.
          </li>
        )}
        {settling.length > 0 && <li>Settling with Razorpay: {rupees(sumSentPaise(settling))} (updates automatically)</li>}
        {done.length > 0 && <li>Already refunded: {rupees(sumSentPaise(done))}</li>}
        {movedPaise > 0 && <li>Moved to other orders (not refunded): <span className="font-medium">{rupees(movedPaise)}</span></li>}
        {done.filter((c) => c.refund?.razorpayRefundId).map((c) => (
          <li key={`done-${c._id}`} className="text-xs text-gray-500">
            Razorpay refund {c.refund?.razorpayRefundId}
            {c.refund?.initiatedAt ? ` · ${formatLongDateIST(c.refund.initiatedAt)}` : ''}
            {c.refund?.reconciledAt ? ' · found with Check Razorpay' : ''}
          </li>
        ))}
        {failed.map((c) => c.refund?.failureReason && (
          <li key={c._id} className="text-xs text-red-600">Last attempt failed: {c.refund.failureReason}</li>
        ))}
      </ul>

      {canRefund && (
        <>
          <button
            onClick={handleRefundAll}
            disabled={busy}
            className="w-full px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? 'Processing…' : duePaise > 0 ? `Refund ${rupees(duePaise)}` : 'Refund'}
          </button>
          <div className="mt-2">
            {/*
              Refunded by hand in the Razorpay dashboard? That never reaches this system on
              its own. This reads Razorpay and records it (it runs once by itself when the
              order opens); it never sends money.
            */}
            <CheckRazorpayButton
              orderId={orderId}
              auto
              disabled={busy}
              onChanged={() => { load(); onChanged?.(); }}
            />
          </div>
          {duePaise > 0 && (
            <div className="mt-2">
              {/* Use the money for another order of this customer instead of refunding it. */}
              <button
                type="button"
                onClick={() => setTransferOpen(true)}
                disabled={busy}
                className="w-full px-4 py-2 border border-gray-300 text-gray-800 text-sm font-medium rounded-md hover:bg-gray-50 disabled:opacity-60"
              >
                Transfer to another order
              </button>
            </div>
          )}
          <p className="mt-2 text-xs text-gray-500">
            Sends every refund still owed on this order to the original payment method. Already-refunded
            items are never sent again. Refunded by hand in the Razorpay dashboard? Press &ldquo;Check
            Razorpay&rdquo; to record it. If you paid the customer by cash/NEFT instead, use &ldquo;Mark paid
            offline&rdquo; on that cancellation in the Cancellations panel. Customer wants another product
            instead? &ldquo;Transfer to another order&rdquo; moves the money to their new order, and they pay only
            the difference.
          </p>
        </>
      )}
      <TransferToOrderDialog
        orderId={orderId}
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        onDone={() => { load(); onChanged?.(); }}
      />
    </div>
  );
}
