'use client';

import { useState } from 'react';
import Link from 'next/link';
import EntityLink from '@/components/ui/EntityLink';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, FileText, Link2, Loader2, Plus, ReceiptText, Split, Trash2, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import BankTransferForm from './BankTransferForm';
import CustomerBankCard from './CustomerBankCard';
import OrderExtraCharges from '@/components/payments/extras/OrderExtraCharges';
import ProductChanges from '@/components/staff/work/ProductChanges';
import { OrderCollectionBox } from '@/components/payments/extras/OrderCollection';
import HoldControl from './HoldControl';
import QuoteDiscountSummary from './QuoteDiscountSummary';
import OrderNetSummary from '@/components/orders/OrderNetSummary';
import OrderInstallerCard from '@/components/installerRequests/OrderInstallerCard';
import LifeCycleCard from '@/components/lifeCycle/LifeCycleCard';
import DownloadSummaryButton from '@/components/staff/DownloadSummaryButton';
import PaymentLinkCard from './PaymentLinkCard';
import { PayDetailsCard, PayDetailsForm } from './PayDetails';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { errorMessage, paymentRequestHref, rupees, type PaymentPart, type SalesOrder } from './types';

const PART_STATUS: Record<PaymentPart['status'], { text: string; cls: string }> = {
  paid: { text: 'Paid', cls: 'bg-green-100 text-green-800' },
  pending: { text: 'Waiting for payment', cls: 'bg-amber-100 text-amber-800' },
  expired: { text: 'Link expired', cls: 'bg-red-100 text-red-800' },
  cancelled: { text: 'Cancelled', cls: 'bg-gray-200 text-gray-700' },
};

const paise = (n: number) => Math.round(n * 100);

/** Split `amount` into `parts` near-equal rupee amounts (whole rupees; the last takes the rest). */
export function evenSplit(amount: number, parts: number): number[] {
  if (parts <= 1) return [amount];
  const each = Math.floor(amount / parts);
  const out = Array.from({ length: parts - 1 }, () => each);
  out.push(Math.round((amount - each * (parts - 1)) * 100) / 100);
  return out;
}

function RequestPayment({ order, onDone }: { order: SalesOrder; onDone: () => void }) {
  const toRequest = order.payment?.amountToRequest ?? order.totalAmount;
  const [amounts, setAmounts] = useState<string[]>([String(toRequest)]);
  const [error, setError] = useState('');

  const values = amounts.map((a) => Number(a));
  const entered = values.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
  const left = (paise(toRequest) - paise(entered)) / 100;
  const invalid = values.some((v) => !Number.isFinite(v) || v < 1);

  const request = useMutation({
    mutationFn: () => apiClient.post(`/staff/sales/orders/${order.id}/payment-parts`, { amounts: values }),
    onSuccess: () => {
      const n = values.length;
      showActionMessage({
        id: `sales-order:${order.id}`, title: `${n === 1 ? 'Payment link' : `${n} payment links`} ready for ${order.orderNumber}`,
        detail: `${rupees(toRequest)} in total. Razorpay sends ${n === 1 ? 'it' : 'them'} to the customer’s phone or email, if the order has one.`,
        next: `you can also share ${n === 1 ? 'the link' : 'each link'} yourself. The order goes to Procurement when everything is paid.`,
      });
      setError(''); onDone();
    },
    onError: (e) => setError(errorMessage(e, 'Could not create the payment links.')),
  });

  const splitInto = (n: number) => setAmounts(evenSplit(toRequest, n).map(String));

  return (
    <section className="rounded-xl border border-blue-200 bg-blue-50/50 p-5">
      <h2 className="text-sm font-semibold text-gray-900">Request payment — {rupees(toRequest)}</h2>
      <p className="mb-4 text-sm text-gray-600">
        One link for the whole amount, or split it into parts (for example to stay under Razorpay&apos;s per-payment limit). Each part is its own secure link; the order goes to Procurement when every part is paid.
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-gray-600">Split evenly:</span>
        {[1, 2, 3, 4].map((n) => (
          <button key={n} type="button" onClick={() => splitInto(n)}
            className="rounded-full border border-gray-300 bg-white px-3 py-1 font-medium text-gray-700 hover:border-blue-500 hover:text-blue-700">
            {n === 1 ? 'One payment' : `${n} parts`}
          </button>
        ))}
      </div>

      <ul className="space-y-2">
        {amounts.map((a, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-sm text-gray-700">Part {i + 1}</span>
            <div className="relative w-48">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">₹</span>
              <input
                aria-label={`Amount for part ${i + 1}`}
                inputMode="decimal"
                value={a}
                onChange={(e) => setAmounts(amounts.map((x, j) => (j === i ? e.target.value.replace(/[^\d.]/g, '') : x)))}
                className="w-full rounded-lg border border-gray-300 py-2 pl-7 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </div>
            {amounts.length > 1 && (
              <button type="button" aria-label={`Remove part ${i + 1}`} onClick={() => setAmounts(amounts.filter((_, j) => j !== i))}
                className="p-2 text-gray-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
            )}
          </li>
        ))}
      </ul>
      {amounts.length < 10 && (
        <button type="button" onClick={() => setAmounts([...amounts, left > 0 ? String(left) : ''])}
          className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:text-blue-900">
          <Plus className="h-4 w-4" /> Add a part
        </button>
      )}

      <p className={`mt-3 text-sm ${left === 0 ? 'text-green-700' : 'font-medium text-red-700'}`} aria-live="polite">
        {left === 0 ? `Adds up to ${rupees(toRequest)} ✓` : left > 0 ? `${rupees(left)} still to assign` : `${rupees(-left)} too much`}
      </p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="button" disabled={request.isPending || left !== 0 || invalid}
        onClick={() => request.mutate()}
        className="mt-3 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
        {request.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Split className="h-4 w-4" />}
        {amounts.length === 1 ? 'Create payment link' : `Create ${amounts.length} payment links`}
      </button>
    </section>
  );
}

/**
 * A quotation-first order's payment: what is in, what is waiting, and the links to
 * send. Money is confirmed only by Razorpay (webhook / reconciliation) — nothing
 * on this screen marks anything paid.
 */
export default function SalesOrderPayment({ id, startWithDetails = false }: { id: string; startWithDetails?: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  // How the customer is asked to pay: bank / GPay QR / other details, or a Razorpay link.
  const [choice, setChoice] = useState<null | 'details' | 'link'>(startWithDetails ? 'details' : null);
  // "Customer already paid": the receipt form, opened from the buttons above it too.
  const [recordPaid, setRecordPaid] = useState(false);
  // A receipt dropped into the QR box comes along, already attached.
  const [carried, setCarried] = useState<File[]>([]);
  const customerPaid = (files: File[] = []) => { setCarried(files); setChoice(null); setRecordPaid(true); };
  const q = useQuery({
    queryKey: staffKeys.salesOrder(id),
    queryFn: () => apiClient.get<{ order: SalesOrder }>(`/staff/sales/orders/${encodeURIComponent(id)}`),
    // Payments land from the customer's phone — keep it fresh while open.
    refetchInterval: 20_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
  const cancelPart = useMutation({
    mutationFn: (partId: string) => apiClient.post(`/staff/sales/orders/${encodeURIComponent(id)}/payment-parts/${partId}/cancel`, {}),
    onSuccess: (_res, partId) => {
      const part = q.data?.order.payment?.parts.find((p) => p.id === partId);
      showActionMessage({
        id: `sales-order:${id}`, title: `Payment link cancelled for ${q.data?.order.orderNumber ?? 'this order'}`,
        detail: `${part ? `The ${rupees(part.amount)} link` : 'The link'} no longer works.`,
        next: 'make a new link when you are ready to ask for that amount again.',
      });
      setError(''); refresh();
    },
    onError: (e) => setError(errorMessage(e, 'Could not cancel that link.')),
  });
  const cancelOrder = useMutation({
    mutationFn: () => apiClient.post(`/staff/sales/orders/${encodeURIComponent(id)}/cancel`, {}),
    onSuccess: () => {
      const order = q.data?.order;
      showActionMessage({
        id: `sales-order:${id}`, title: `Order ${order?.orderNumber ?? ''} cancelled`.replace('  ', ' '),
        detail: `${order ? `${order.customer.name}, ${rupees(order.totalAmount)}. ` : ''}Its waiting payment links no longer work.`,
      });
      setError(''); refresh();
    },
    onError: (e) => setError(errorMessage(e, 'Could not cancel the order.')),
  });

  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading order…</p>;
  if (q.isError || !q.data) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load this order.')}</p>;

  const o = q.data.order;
  const pay = o.payment;
  const parts = pay?.parts ?? [];
  const paid = o.paymentStatus === 'paid' || o.paymentStatus === 'refunded';
  const open = o.status === 'awaiting_payment' && !paid;
  // A fully paid order paid by one link or bank transfer has no paid parts.
  const received = paid ? o.totalAmount : (pay?.amountPaid ?? 0);
  const pct = o.totalAmount > 0 ? Math.min(100, Math.round((received / o.totalAmount) * 100)) : 0;
  const anyPaid = parts.some((p) => p.status === 'paid');
  // Recorded as paid by bank transfer: accounts is checking — no new link, no cancel.
  const transferWaiting = open && !!o.bankTransferPending;
  const canPay = open && !transferWaiting;
  const askHowToPay = canPay && !o.payDetails && parts.length === 0 && choice === null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Order</p>
          <h1 className="text-2xl font-bold text-gray-900">{o.orderNumber}</h1>
          <p className="text-sm text-gray-500">
            {o.customer.name} · {o.customer.phone}
            {o.customer.alternatePhone && <> · Alt: {o.customer.alternatePhone}</>}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Link href="/team/sales" className="text-sm font-medium text-blue-700 hover:text-blue-900">← All orders</Link>
          {/* The summary the customer was emailed, to forward on WhatsApp. */}
          {paid && <DownloadSummaryButton orderId={o.id} orderNumber={o.orderNumber} />}
        </div>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        {o.collection ? (
          // Server figures: original + extra charges = total to collect, paid so far, balance.
          <OrderCollectionBox c={o.collection} />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-4 text-sm">
              <div><p className="text-xs text-gray-500">Order total</p><p className="text-lg font-bold text-gray-900">{rupees(o.totalAmount)}</p></div>
              <div><p className="text-xs text-gray-500">Received</p><p className="text-lg font-bold text-green-700">{rupees(received)}</p></div>
              <div><p className="text-xs text-gray-500">Still to pay</p><p className="text-lg font-bold text-gray-900">{rupees(Math.max(0, o.totalAmount - received))}</p></div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Paid so far">
              <div className="h-full bg-green-600 transition-all" style={{ width: `${pct}%` }} />
            </div>
          </>
        )}
        {paid && <p className="mt-3 text-sm font-medium text-green-800">Fully paid — the order is with Procurement.</p>}
        {paid && o.offlinePayment?.method === 'bank_transfer' && (
          <p className="mt-1 text-sm text-gray-600">
            Paid by bank transfer (UTR {o.offlinePayment.reference}){o.offlinePayment.confirmedBy ? `, confirmed by ${o.offlinePayment.confirmedBy}` : ''}.
          </p>
        )}
        {o.status === 'cancelled' && <p className="mt-3 text-sm font-medium text-gray-600">This order was cancelled.</p>}
        {o.net && (
          <div className="mt-4 border-t border-gray-100 pt-3 text-sm">
            <OrderNetSummary net={o.net} tone="staff" />
          </div>
        )}
        {o.discount && (
          <div className="mt-4 border-t border-gray-100 pt-3">
            <QuoteDiscountSummary subtotal={o.subtotal ?? o.totalAmount} discount={o.discount} total={o.totalAmount} totalLabel="Order total" />
          </div>
        )}
        {o.quotation && (
          <p className="mt-3 text-xs text-gray-500">
            From quotation{' '}
            <EntityLink type="quotation" id={o.quotation.id} value={o.quotation.number} label="Quotation number" linkClassName="font-medium" />
            {open && !anyPaid && !transferWaiting && ' — to change the items, price or discount, open it and choose Edit quotation.'}
          </p>
        )}
      </section>

      <LifeCycleCard orderId={o.id} />
      <OrderInstallerCard orderId={o.id} />

      {transferWaiting && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <span className="font-semibold">Bank transfer recorded — waiting for accounts.</span> They will check the bank and confirm it, and the order then goes to Procurement. If they reject it, you will see why in team chat and can record it again or send a new link.{' '}
          <Link href="/team/bank-transfers" className="font-medium text-amber-950 underline">See it and its receipt in Bank transfers</Link>
        </p>
      )}

      {canPay && (
        <HoldControl base={`/staff/sales/orders/${encodeURIComponent(o.id)}`} hold={o.hold} what="order" name={o.orderNumber} onDone={refresh} />
      )}

      {/* How to pay: nothing chosen yet → ask; details saved → the card to share; Razorpay link → as before. */}
      {askHowToPay && (
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-gray-900">How will the customer pay?</h2>
          <p className="mb-3 text-xs text-gray-500">You can change this until the payment is recorded.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setChoice('details')}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              <Banknote className="h-4 w-4" /> Bank transfer / GPay QR / other
            </button>
            <button type="button" onClick={() => setChoice('link')}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">
              <Link2 className="h-4 w-4" /> Razorpay payment link
            </button>
            <button type="button" onClick={() => customerPaid()}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-50">
              <ReceiptText className="h-4 w-4" /> Customer already paid — attach receipt
            </button>
          </div>
        </section>
      )}
      {canPay && choice === 'details' && (
        <PayDetailsForm order={o} onCancel={() => setChoice(null)} onDone={() => { setChoice(null); refresh(); }}
          onCustomerPaid={anyPaid ? undefined : customerPaid} />
      )}
      {/* Not on a cancelled order (e.g. replaced by an edited quotation): its share
          buttons would send the customer an amount nobody should pay. */}
      {o.payDetails && o.status !== 'cancelled' && choice !== 'details' && (
        <PayDetailsCard order={o} details={o.payDetails} canChange={canPay} onChange={() => setChoice('details')} />
      )}
      {canPay && o.payDetails && parts.length === 0 && choice === null && pay && pay.amountToRequest > 0 && (
        <button type="button" onClick={() => setChoice('link')} className="text-sm font-medium text-blue-700 hover:underline">
          Also send a Razorpay payment link
        </button>
      )}
      {canPay && pay && pay.amountToRequest > 0 && (choice === 'link' || parts.length > 0) && (
        <RequestPayment key={pay.amountToRequest} order={o} onDone={() => { setChoice(null); refresh(); }} />
      )}

      {canPay && !anyPaid && <BankTransferForm order={o} onDone={refresh} open={recordPaid} onOpenChange={setRecordPaid} initialFiles={carried} showButton={!askHowToPay} />}

      {parts.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-gray-900">Payment links</h2>
            <a href={paymentRequestHref(o.id)} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">
              <FileText className="h-4 w-4 text-emerald-700" /> Payment request PDF
            </a>
          </div>
          <ul className="space-y-3">
            {parts.map((p) => (
              <li key={p.id} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-900">Payment {p.n} · {rupees(p.amount)}</p>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${PART_STATUS[p.status].cls}`}>{PART_STATUS[p.status].text}</span>
                    {canPay && (p.status === 'pending' || p.status === 'expired') && (
                      <button type="button" disabled={cancelPart.isPending}
                        onClick={() => {
                          if (window.confirm(`Cancel the ${rupees(p.amount)} link? You can then request that amount again.`)) cancelPart.mutate(p.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:border-red-300 hover:text-red-700 disabled:opacity-50">
                        <X className="h-3.5 w-3.5" /> Cancel link
                      </button>
                    )}
                  </div>
                </div>
                {p.status === 'paid' && p.paidAt && <p className="mt-1 text-xs text-gray-500">Received {formatDateTimeIST(p.paidAt)}</p>}
                {p.status === 'expired' && <p className="mt-1 text-xs text-red-700">Not paid in time. Cancel it, then request this amount again.</p>}
                {p.status === 'pending' && p.url && (
                  <div className="mt-3 rounded-lg bg-gray-50 p-4">
                    <PaymentLinkCard
                      url={p.url}
                      orderNumber={`${o.orderNumber} (payment ${p.n} of ${parts.filter((x) => x.status !== 'cancelled').length})`}
                      amount={p.amount}
                      customerName={o.customer.name}
                      customerPhone={o.customer.phone}
                      expiresAt={p.expiresAt}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="rounded-2xl border border-gray-200 bg-white p-4 empty:hidden">
        <OrderExtraCharges orderId={o.id} />
      </div>

      {/* An out-of-stock product changed for another one: the seller answers the customer's questions about it.
          Never on an order still waiting for its payment, so nothing is asked for there. */}
      {!open && (
        <div className="rounded-2xl border border-gray-200 bg-white p-4 empty:hidden">
          <ProductChanges orderId={o.id} />
        </div>
      )}

      <CustomerBankCard kind="order" id={o.id} />

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {canPay && !anyPaid && (
        <button type="button" disabled={cancelOrder.isPending}
          onClick={() => { if (window.confirm(`Cancel order ${o.orderNumber}? Every waiting payment link stops working.`)) cancelOrder.mutate(); }}
          className="rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
          {cancelOrder.isPending ? 'Cancelling…' : 'Cancel order'}
        </button>
      )}
    </div>
  );
}
