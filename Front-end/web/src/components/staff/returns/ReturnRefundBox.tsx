'use client';

/**
 * The customer refund, for accounts. Every figure here is the SERVER's: the screen asks
 * for a preview of exactly the choices on screen and the button shows that number; the
 * refund route recomputes it again before anything is paid. Nothing is added up here.
 *
 *   - Razorpay orders: anyone in accounts sends it, at any amount (or an admin).
 *   - Bank-transfer / cash orders: accounts types the customer's bank details and sends
 *     the refund to the admin, who pays it and records the UTR
 *     (RefundPayoutBox). Money already handed back (cash at the counter) can still be
 *     recorded here directly with its reference.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import type { RefundPreview, ReturnDetail } from './types';
import { OFFLINE_REFUND_METHODS, type OfflineRefundMethod } from '@/lib/offlineRefund';
import { input, primary, secondary } from './ui';
import { PayoutForm, PayoutWaiting } from './RefundPayoutBox';
import { DateField } from '@/components/ui/DateField';

type PreviewRes = { success: boolean; preview: RefundPreview };

type DeductionChange = NonNullable<NonNullable<ReturnDetail['refundDetail']>['deductionChanges']>[number];

/** What operations changed on the pickup cost after inspection — so Accounts approves the new figure knowingly. */
const PickupChanges = ({ changes }: { changes?: DeductionChange[] }) => (changes?.length ? (
  <div role="note" className="space-y-1 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
    <p className="font-semibold">The pickup cost was changed after inspection</p>
    <ul className="space-y-0.5">
      {changes.map((c, i) => (
        <li key={i}>
          {rupees(c.from)} → {rupees(c.to)}{c.byName ? ` by ${c.byName}` : ''}, {new Date(c.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}. Reason: {c.reason}
        </li>
      ))}
    </ul>
  </div>
) : null);

const Line = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
  <div className={`flex justify-between gap-4 ${strong ? 'font-semibold text-gray-900' : 'text-gray-700'}`}><span>{k}</span><span>{v}</span></div>
);

export default function ReturnRefundBox({ r }: { r: ReturnDetail }) {
  const qc = useQueryClient();
  const [services, setServices] = useState<string[]>([]);
  const [creditNoteNo, setCreditNoteNo] = useState('');
  // Money that leaves us cannot be pulled back: the first press only asks, the second sends.
  // Any change to what is ticked drops back to the first step, so the amount confirmed is
  // always the amount on screen.
  const [confirming, setConfirming] = useState(false);
  // Bank-transfer / cash orders: how the money went back and its reference (UTR).
  const offline = r.refundRoute === 'offline';
  const [offlineMethod, setOfflineMethod] = useState<OfflineRefundMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState('');
  // Bank-transfer / cash: send the bank details to the admin (default), or record money already paid back.
  const [paidSelf, setPaidSelf] = useState(false);
  const waiting = offline && r.payout?.status === 'waiting_admin';
  const toAdmin = offline && !paidSelf;
  const done = r.refundDetail?.status === 'completed' || r.refundDetail?.status === 'processing';
  const choices = { serviceLines: services.map((orderItemId) => ({ orderItemId })) };

  const preview = useQuery({
    queryKey: staffKeys.returnPreview(r.id, choices),
    queryFn: () => apiClient.post<PreviewRes>(`/staff/returns/${r.id}/refund-preview`, choices),
    enabled: r.can.refund && !done,
    retry: false,
  });

  const send = useMutation({
    // expectedAmount: the figure on screen. The server sends its OWN figure, and refuses
    // (409) when that moved since this preview — Accounts then sees and approves the new one.
    mutationFn: () => apiClient.post(`/staff/returns/${r.id}/refund`, {
      ...choices, creditNoteNo: creditNoteNo.trim() || undefined, expectedAmount: preview.data?.preview.refundNow,
      ...(offline && { method: 'offline', offlineMethod, reference: reference.trim(), paidAt: paidAt || undefined }),
    }),
    onSuccess: () => {
      const amount = rupees(preview.data?.preview.refundNow ?? 0);
      showActionMessage(offline
        ? { id: `return:${r.id}`, title: `Refund recorded for return ${r.ref}`, detail: `${amount} already paid back to the customer. No money was sent now.` }
        : { id: `return:${r.id}`, title: `Refund sent to Razorpay for return ${r.ref}`, detail: `${amount} to the customer’s original payment.`, next: 'Razorpay returns it to the customer. This return shows when it is complete.' });
      qc.invalidateQueries({ queryKey: staffKeys.returns() });
    },
    onError: () => {
      setConfirming(false);
      qc.invalidateQueries({ queryKey: staffKeys.returns() });
    },
  });

  if (done) {
    const d = r.refundDetail!;
    return (
      <section className="space-y-1 rounded-lg border border-green-200 bg-green-50 p-3 text-sm">
        <h4 className="font-semibold text-green-900">Refund {d.status === 'completed' ? 'sent' : 'on its way'}: {rupees(d.finalAmount || 0)}</h4>
        <Line k="Item(s)" v={rupees(d.productValue || 0)} />
        {!!d.shippingShare && <Line k="Delivery charge share" v={`+ ${rupees(d.shippingShare)}`} />}
        {(d.serviceLines || []).map((l) => <Line key={l.orderItemId} k={l.name} v={`+ ${rupees(l.amountPaise / 100)}`} />)}
        {!!d.pickupDeduction && <Line k={`Pickup cost${d.pickupDeductionReason ? ` (${d.pickupDeductionReason})` : ''}`} v={`− ${rupees(d.pickupDeduction)}`} />}
        {d.creditNoteNo && <Line k="GST credit note" v={d.creditNoteNo} />}
        <PickupChanges changes={d.deductionChanges} />
      </section>
    );
  }

  const p = preview.data?.preview;
  const capped = p && p.refundNow < p.breakdown.total;
  return (
    <section className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
      <h4 className="font-semibold text-gray-900">{offline ? 'Refund by bank transfer' : 'Refund to the customer\'s original payment'}</h4>
      {offline && !waiting && (
        <p className="text-xs text-gray-600">
          {toAdmin
            ? 'This order was paid by bank transfer or cash, so the site cannot send the money. Enter the customer\'s bank details and send it to the admin, who pays it and records the UTR.'
            : 'Already paid the customer back yourself (for example cash at the counter)? Record it here with the reference.'}
        </p>
      )}
      {offline && !waiting && r.payout?.status === 'rejected' && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          The admin sent this back{r.payout.decidedByName ? ` (${r.payout.decidedByName})` : ''}: {r.payout.rejectReason}. Fix the details and send it again.
        </p>
      )}
      {preview.isPending && <p className="flex items-center gap-2 text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Working out the refund…</p>}
      {preview.isError && <p role="alert" className="text-xs text-red-700">{errorMessage(preview.error, 'Could not work out the refund.')}</p>}
      {p && (
        <>
          <PickupChanges changes={r.refundDetail?.deductionChanges} />
          <div className="space-y-1 rounded bg-white p-2">
            <Line k="Item(s) — what the customer paid" v={rupees(p.breakdown.goodsNet)} />
            {p.breakdown.shippingShare > 0 && <Line k="Delivery charge share (our fault)" v={`+ ${rupees(p.breakdown.shippingShare)}`} />}
            {p.breakdown.service > 0 && <Line k="Installation (our fault)" v={`+ ${rupees(p.breakdown.service)}`} />}
            {p.breakdown.pickupDeduction > 0 && <Line k="Pickup cost (customer's reason)" v={`− ${rupees(p.breakdown.pickupDeduction)}`} />}
            {p.breakdown.restocking > 0 && <Line k="Restocking" v={`− ${rupees(p.breakdown.restocking)}`} />}
            <Line k="Refund" v={rupees(p.refundNow)} strong />
            {capped && <p className="text-xs text-amber-700">Capped at what is left of what the customer paid on this order.</p>}
          </div>
          {waiting && r.payout ? <PayoutWaiting r={r} payout={r.payout} /> : (
            <>
              {p.hasOurFault && p.serviceLineOptions.length > 0 && (
                <fieldset className="space-y-1">
                  <legend className="text-xs font-semibold text-gray-700">Installation on the bill to refund (our fault)</legend>
                  {p.serviceLineOptions.map((o) => (
                    <label key={o.orderItemId} className={`flex items-center gap-2 text-xs ${o.alreadyRefunded ? 'opacity-50' : ''}`}>
                      <input type="checkbox" disabled={o.alreadyRefunded} checked={services.includes(o.orderItemId)}
                        onChange={(e) => { setConfirming(false); setServices(e.target.checked ? [...services, o.orderItemId] : services.filter((x) => x !== o.orderItemId)); }} />
                      {o.name} — paid {rupees(o.netPaid)}{o.alreadyRefunded ? ' (already refunded)' : ''}
                    </label>
                  ))}
                </fieldset>
              )}
              <input className={input} placeholder="GST credit note number (optional)" value={creditNoteNo} onChange={(e) => setCreditNoteNo(e.target.value)} />
              {toAdmin ? (
                <>
                  {!p.canSend && <p className="text-xs text-amber-800">Customer refunds are sent by the accounts team or an admin.</p>}
                  {p.canSend && <PayoutForm key={r.payout?.rev ?? 0} r={r} amount={p.refundNow} serviceLines={services} creditNoteNo={creditNoteNo} />}
                </>
              ) : (
                <>
                  {offline && paidSelf && (
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-gray-700">How you paid it back
                        <select className={input} value={offlineMethod} onChange={(e) => { setConfirming(false); setOfflineMethod(e.target.value as OfflineRefundMethod); }}>
                          {OFFLINE_REFUND_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-gray-700">UTR / reference (required)
                        <input className={input} placeholder="e.g. UTR 412345678901" value={reference} onChange={(e) => { setConfirming(false); setReference(e.target.value); }} />
                      </label>
                      <label className="block text-xs font-semibold text-gray-700">Date paid (optional)
                        <DateField className={input} value={paidAt} onChange={(v) => setPaidAt(v)} />
                      </label>
                    </div>
                  )}
                  {p.fullRefundOnly && p.refundNow < p.orderTotal && (
                    <p className="text-xs text-red-700">Paid by {p.paidBy || 'Debit Card EMI'}: the bank only refunds the full order. Ask an admin to settle it.</p>
                  )}
                  {!p.canSend && (
                    <p className="text-xs text-amber-800">Customer refunds are sent by the accounts team or an admin.</p>
                  )}
                  {confirming ? (
                    <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2" role="group" aria-label="Confirm the refund">
                      <p className="text-xs font-semibold text-amber-900">
                        {offline
                          ? `Record ${rupees(p.refundNow)} as paid back by ${OFFLINE_REFUND_METHODS.find((m) => m.value === offlineMethod)?.label} (ref ${reference.trim()})? Only do this once the money has left our bank.`
                          : `Send ${rupees(p.refundNow)} to the customer's original payment? This cannot be undone.`}
                      </p>
                      <div className="flex gap-2">
                        <button type="button" className={primary} disabled={send.isPending || preview.isFetching} onClick={() => send.mutate()}>
                          {send.isPending ? 'Saving…' : offline ? `Yes, record ${rupees(p.refundNow)}` : `Yes, send ${rupees(p.refundNow)}`}
                        </button>
                        <button type="button" className={secondary} disabled={send.isPending} onClick={() => setConfirming(false)}>Back</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className={primary}
                      disabled={send.isPending || preview.isFetching || !p.canSend || p.refundNow <= 0 || (p.fullRefundOnly && p.refundNow < p.orderTotal) || (offline && !reference.trim())}
                      onClick={() => setConfirming(true)}>
                      {offline ? `Record refund of ${rupees(p.refundNow)}` : `Send refund of ${rupees(p.refundNow)}`}
                    </button>
                  )}
                </>
              )}
              {offline && (
                <button type="button" className="text-xs font-medium text-blue-700 underline" onClick={() => { setConfirming(false); setPaidSelf((x) => !x); }}>
                  {paidSelf ? 'Send the bank details to the admin instead' : 'Already paid the customer yourself? Record it instead'}
                </button>
              )}
            </>
          )}
        </>
      )}
      {send.isError && <p role="alert" className="text-xs text-red-700">{errorMessage(send.error, 'The refund could not be sent.')}</p>}
    </section>
  );
}
