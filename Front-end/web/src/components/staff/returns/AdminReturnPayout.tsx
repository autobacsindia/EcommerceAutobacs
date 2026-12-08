'use client';

/**
 * Admin → Returns: the truth about HOW a passed return's refund is paid, shown where
 * the admin's own refund form sits.
 *
 * That form offers "Refund via Razorpay" / "Already paid offline" and knew nothing of a
 * bank-transfer refund Accounts had sent to the admin (services/returnPayoutService.js):
 * on 2026-12-08 it showed a Razorpay button and no bank details for exactly such a
 * refund. This reads the team panel's view of the return (the one place the bank details
 * are served, to accounts and the admin only) and:
 *
 *   waiting for the admin   shows the SAME box as "Customer refunds to pay" — the bank
 *                           details, who sent it and when, record the UTR / send it
 *                           back — INSTEAD of the form. One pay action, one endpoint.
 *   paid by bank / cash,    says no bank details were collected and that Accounts
 *   nothing sent yet        collects them, then shows the form (for money already paid).
 *   paid through Razorpay   shows the form untouched.
 *
 * It decides nothing about money: every figure and every "may I" comes from the server.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { PayoutWaiting } from './RefundPayoutBox';
import type { ReturnDetail } from './types';

type Res = { success: boolean; return: ReturnDetail };

export default function AdminReturnPayout({ id, onChanged, onRoute, children }: {
  id: string;
  /** The payout stopped waiting (paid, sent back, cancelled): reload the return. */
  onChanged: () => void;
  /** How the order was paid, once known — so the form can open on the right choice. */
  onRoute?: (route: ReturnDetail['refundRoute']) => void;
  /** The admin's own refund form. */
  children: ReactNode;
}) {
  const q = useQuery({
    queryKey: staffKeys.returnOne(id),
    queryFn: () => apiClient.get<Res>(`/staff/returns/${id}`),
  });
  const r = q.data?.return;
  const waiting = r?.payout?.status === 'waiting_admin';
  const route = r?.refundRoute;

  // Callbacks in refs: the effects below fire on what the SERVER said, not on a re-render.
  const cb = useRef({ onChanged, onRoute });
  cb.current = { onChanged, onRoute };
  useEffect(() => { if (route) cb.current.onRoute?.(route); }, [id, route]);
  const wasWaiting = useRef(false);
  useEffect(() => {
    if (wasWaiting.current && r && !waiting) cb.current.onChanged();
    wasWaiting.current = waiting;
  }, [r, waiting]);

  // Never flash a Razorpay button before we know whether this is a bank-transfer refund.
  if (q.isPending) return <p className="text-sm text-gray-500">Checking how this refund is paid…</p>;
  if (!r) {
    return (
      <>
        <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
          Could not check whether Accounts sent this refund to you for a bank transfer. Look under Waiting for approval → Customer refunds to pay before refunding here.
        </p>
        {children}
      </>
    );
  }

  if (waiting && r.payout) {
    return (
      <section className="space-y-2" aria-label="Customer refund by bank transfer">
        <p className="font-semibold">Customer refund by bank transfer — Accounts sent it to you to pay</p>
        <p className="text-xs text-gray-600">
          This order was not paid through Razorpay, so there is nothing to refund there. Pay the account below from the bank, then record the UTR — or send it back to Accounts with a reason.
        </p>
        <PayoutWaiting r={r} payout={r.payout} />
      </section>
    );
  }

  if (route === 'offline') {
    const sentBack = r.payout?.status === 'rejected';
    return (
      <>
        <div className="space-y-1 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="note" aria-label="Bank-transfer order">
          <p className="font-semibold">This order was paid by bank transfer or cash — it cannot be refunded through Razorpay.</p>
          {sentBack ? (
            <p>You sent this refund back to Accounts{r.payout?.rejectReason ? `: ${r.payout.rejectReason}` : ''}. Accounts fixes the bank details and sends it again.</p>
          ) : (
            <p>
              The customer&apos;s bank details have not been collected yet. <strong>Accounts</strong> collects them (Team panel → Returns → Refunds to send → “Send to admin for payment”); the refund then shows here for you to pay.
            </p>
          )}
          <p className="text-xs">Only if the money has already been handed back: record it below with “Already paid offline”.</p>
        </div>
        {children}
      </>
    );
  }

  return <>{children}</>;
}
