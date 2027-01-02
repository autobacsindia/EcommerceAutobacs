'use client';

import PreOrderNote from './PreOrderNote';
import { useContext, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { Camera, CheckCircle2, Eye, FileText, Gift, Loader2, MessageCircle, Pencil, Share2, Truck, Undo2, Warehouse } from 'lucide-react';
import AuthContext from '@/context/AuthContext';
import apiClient from '@/lib/api-client';
import { tokenManager } from '@/lib/http/tokenManager';
import DownloadSummaryButton from '@/components/staff/DownloadSummaryButton';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import CustomerBankCard from '@/components/staff/sales/CustomerBankCard';
import { whatsappNumber } from '@/components/staff/sales/PaymentLinkCard';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { STAGE_TONE, PARCEL_STEP_OPTIONS, type LineAction, type ParcelStepStatus, type WorkOrder } from './types';
import LineSupplierPayment, { OrderOtherPayments, useOrderSupplierPayments } from '@/components/payments/OrderSupplierPayments';
import { LinkedSupplierCredit } from '@/components/payments/CreditLinks';
import OrderSupplierBills from '@/components/payments/OrderSupplierBills';
import { displayEmail } from '@/lib/internalEmail';
import ProductLink from '@/components/staff/ProductLink';
import CopyId from '@/components/ui/CopyId';
import EntityLink from '@/components/ui/EntityLink';
import DeliveryPartnerField from '@/components/tracking/DeliveryPartnerField';
import TrackingIdDisplay from '@/components/tracking/TrackingIdDisplay';
import {
  EMPTY_PARTNER, appendPartner, partnerFromParcel, partnerProblem, useDeliveryPartners, type DeliveryPartnerValue,
} from '@/lib/deliveryPartners';
import ParcelEta from './ParcelEta';
import ParcelOverdueReason from './ParcelOverdueReason';
import { LinePrice, OrderMoneySummary } from './OrderMoney';
import SaleHistory from './SaleHistory';
import OrderInstallerCard from '@/components/installerRequests/OrderInstallerCard';
import LifeCycleCard from '@/components/lifeCycle/LifeCycleCard';
import GstInvoiceCard from '@/components/orders/GstInvoiceCard';
import SupplierParts from './SupplierParts';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { dispatchedMessage, etaMessage, parcelEditedMessage, workActionMessage } from './workMessages';
import ProductChanges from './ProductChanges';
import ShipsFrom from './ShipsFrom';
import ReviewWhatsAppButton from '@/components/staff/salesInbox/ReviewWhatsAppButton';
import OrderExtraCharges from '@/components/payments/extras/OrderExtraCharges';
import OrderJourney from '@/components/orders/OrderJourney';
import RaiseReturnButton from '@/components/staff/returns/RaiseReturnDialog';
import PanelOrderRating from '@/components/orderRating/PanelOrderRating';
import CheckRazorpayButton from '@/components/admin/CheckRazorpayButton';
import OfflineRefundDialog from '@/components/admin/OfflineRefundDialog';
import FilePicker from '@/components/payments/FilePicker';
import { money } from '@/components/payments/api';
import { MAX_ATTACHMENTS, MAX_ATTACHMENTS_PER_RECORD, PHOTO_OR_PDF } from '@/lib/attachments';
import { streetLines } from '@/lib/deliveryAddress';
import OrderNetSummary from '@/components/orders/OrderNetSummary';
import OrderPriceCorrections from '@/components/admin/OrderPriceCorrections';

type OrderResponse = { success: boolean; order: WorkOrder };

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-700`;
const secondary = `${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;
const danger = `${btn} border border-red-300 bg-white text-red-700 hover:bg-red-50`;
const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

const REFUND_STATUS: Record<string, string> = {
  pending: 'Approved — not sent yet',
  processing: 'Refund sent — reaching the customer\'s bank',
  completed: 'Refunded',
  failed: 'Refund failed — retry it',
  not_applicable: 'Nothing to refund',
};

/** Multipart POST (the JSON client can't send files), with the same CSRF header it uses. */
async function postForm<T>(endpoint: string, form: FormData, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  await tokenManager.ensureCsrfToken();
  const headers = tokenManager.getHeaders() as Record<string, string>;
  delete headers['Content-Type']; // the browser sets the multipart boundary
  const res = await fetch(`/api/v1${endpoint}`, { method, body: form, headers, credentials: 'include' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body?.message || 'Upload failed'), { rawData: body });
  return body as T;
}

function shippedMessage(o: WorkOrder, parcel: WorkOrder['parcels'][number]) {
  const first = o.customer.name.trim().split(/\s+/)[0] || 'there';
  return [
    `Hi ${first}, your Autobacs India order ${o.orderNumber} has been shipped${parcel.courier ? ` via ${parcel.courier}` : ''}.`,
    parcel.trackingNumber ? `Tracking number: ${parcel.trackingNumber}` : null,
    // Our-warehouse parcels may have no photo: only promise one that exists.
    parcel.photoUrl ? 'We have shared a photo of your parcel. Thank you for shopping with us!' : 'Thank you for shopping with us!',
  ].filter(Boolean).join('\n');
}

type Parcel = WorkOrder['parcels'][number];
type ParcelProof = NonNullable<Parcel['photos']>[number];

/** A parcel's proofs; an older server sends only the first one's URL. */
const proofsOf = (p: Parcel): ParcelProof[] =>
  p.photos ?? (p.photoUrl ? [{ id: 'first', url: p.photoUrl, contentType: 'image/jpeg', name: '' }] : []);

/** Share a parcel's proofs to WhatsApp etc. in one go (the phone's share sheet); a computer downloads them. */
async function shareProofs(proofs: ParcelProof[], baseName: string) {
  const files = await Promise.all(proofs.map(async (p, i) => {
    const res = await fetch(p.url, { credentials: 'include' });
    if (!res.ok) throw new Error('Could not load the photo');
    const blob = await res.blob();
    const ext = (blob.type || p.contentType) === 'application/pdf' ? 'pdf' : 'jpg';
    return new File([blob], `${baseName}${proofs.length > 1 ? `-${i + 1}` : ''}.${ext}`, { type: blob.type || p.contentType });
  }));
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  for (const file of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

/**
 * One order, as a team sees it: items with their stage and the buttons this person
 * may press (the server re-checks every one), the supplier-proof upload, parcels
 * with their photo, refunds and the history.
 */
export default function WorkOrderPanel({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  // Read without useAuth's provider check: the panel also renders where no session is mounted (tests, previews).
  const user = useContext(AuthContext)?.user;
  // The two teams that keep the courier partners (the server allows the same).
  const mayPayCourier = user?.role === 'staff' && ['operations', 'procurement'].includes(user.staff?.team ?? '');
  const asAccounts = user?.role === 'staff' && user.staff?.team === 'accounts';
  const [error, setError] = useState('');
  const supplierPayments = useOrderSupplierPayments(orderId);
  // Made-to-order items whose supplier balance is unpaid cannot ship yet (the server
  // refuses the whole parcel): the ship form shows why instead of offering them.
  const heldBack = new Map<string, string>();
  // …and the supplier payment that is still waiting for it, so the note opens it.
  const heldPay = new Map<string, { id: string; number: string }>();
  for (const d of supplierPayments.data?.deals ?? []) {
    if (d.fullyPaid) continue;
    const waitingPay = d.payments.find((p) => p.status === 'submitted' || p.status === 'approved' || p.status === 'on_hold');
    for (const id of d.itemIds) {
      heldBack.set(id, `Supplier balance ${money(d.balanceDue, d.currency)} not paid yet`);
      if (waitingPay) heldPay.set(id, { id: waitingPay.id, number: waitingPay.number });
    }
  }
  const [editParcel, setEditParcel] = useState<string | null>(null);
  const [parcelFix, setParcelFix] = useState<{ partner: DeliveryPartnerValue; tracking: string }>({ partner: EMPTY_PARTNER, tracking: '' });
  const partners = useDeliveryPartners();
  const partnerOptions = partners.data ?? [];
  const [parcelFiles, setParcelFiles] = useState<File[]>([]);
  const [removeProofs, setRemoveProofs] = useState<string[]>([]);
  // Operations: the courier step being added to one parcel.
  const [stepFor, setStepFor] = useState<{ parcelId: string; status: ParcelStepStatus | ''; note: string } | null>(null);
  const [noteFor, setNoteFor] = useState<{ itemId: string; kind: 'reject' } | null>(null);
  const [note, setNote] = useState('');
  /** The refund being recorded as "paid outside the website". */
  const [markPaid, setMarkPaid] = useState<{ id: string; amount: number; subject: string } | null>(null);

  const q = useQuery({
    queryKey: staffKeys.workOrder(orderId),
    queryFn: () => apiClient.get<OrderResponse>(`/staff/work/orders/${orderId}`),
  });

  const done = (res: OrderResponse) => {
    setError('');
    queryClient.setQueryData(staffKeys.workOrder(orderId), res);
    // Refresh the lists (an action moves the order between them) — but not this
    // order: the reply above IS its fresh state, so refetching it would be waste.
    const self = staffKeys.workOrder(orderId);
    queryClient.invalidateQueries({
      queryKey: staffKeys.orders(),
      predicate: (query) => JSON.stringify(query.queryKey) !== JSON.stringify(self),
    });
  };
  /** The order as it was on screen, before the reply replaces it. */
  const shown = () => queryClient.getQueryData<OrderResponse>(staffKeys.workOrder(orderId))?.order;
  /** A parcel left: any of the three dispatch forms. */
  const shipped = (res: OrderResponse) => {
    if (res?.order) showActionMessage(dispatchedMessage(shown(), res.order));
    done(res);
  };
  /** "Check Razorpay" changed this order's refunds: reload it and the lists it sits in. */
  const refreshAfterCheck = () => { queryClient.invalidateQueries({ queryKey: staffKeys.orders() }); };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiClient.post<OrderResponse>(`/staff/work/orders/${orderId}${path}`, body),
    onSuccess: (res, { path, body }) => {
      const message = res?.order && workActionMessage(path, body as Record<string, unknown>, shown(), res.order);
      if (message) showActionMessage(message);
      done(res); setNoteFor(null); setNote(''); setStepFor(null);
    },
    onError: (e) => setError(errorMessage(e, 'That did not work. Please try again.')),
  });
  // Correct a parcel's dispatch details (any time while it is in transit).
  const editParcelMutation = useMutation({
    mutationFn: async (shipmentId: string) => {
      const form = new FormData();
      // No partner chosen ("Not known yet") clears the courier, as the old free-text box did.
      if (parcelFix.partner.code) appendPartner(form, parcelFix.partner, partnerOptions);
      else form.append('courierName', '');
      form.append('trackingNumber', parcelFix.tracking.trim());
      for (const f of parcelFiles) form.append('photo', f, f.name);
      if (removeProofs.length) form.append('removePhotoIds', JSON.stringify(removeProofs));
      return postForm<OrderResponse>(`/staff/work/orders/${orderId}/parcels/${shipmentId}`, form, 'PUT');
    },
    onSuccess: (res, shipmentId) => {
      if (res?.order) showActionMessage(parcelEditedMessage(res.order, shipmentId));
      done(res); setEditParcel(null); setParcelFiles([]); setRemoveProofs([]);
    },
    onError: (e) => setError(errorMessage(e, 'Could not save the dispatch details.')),
  });

  // Expected delivery date on a parcel in transit (server re-checks the date and who may set it).
  const etaMutation = useMutation({
    mutationFn: ({ shipmentId, date, previousDate }: { shipmentId: string; date: string; previousDate: string }) =>
      apiClient.put<OrderResponse>(`/staff/work/orders/${orderId}/parcels/${shipmentId}/eta`, { date, previousDate }),
    onSuccess: (res, { shipmentId, date, previousDate }) => {
      if (res?.order) showActionMessage(etaMessage(res.order, shipmentId, date, previousDate));
      done(res);
    },
    onError: (e) => setError(errorMessage(e, 'Could not save the expected delivery date.')),
  });

  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load this order.')}</p>;
  const o = q.data.order;
  const a = o.shippingAddress;
  const busy = act.isPending;
  // Accounts / admin only (the server sends null to other teams).
  const priceOf = new Map((o.money?.lines ?? []).map((l) => [l.itemId, l]));
  // Bought from several suppliers: it ships once every part is paid (the server refuses earlier).
  for (const l of o.lines) if (l.partsWaiting) heldBack.set(l.itemId, `Waiting for every supplier part — ${l.partsWaiting}`);

  function lineButtons(line: WorkOrder['lines'][number]) {
    const has = (x: LineAction) => line.actions.includes(x);
    const path = `/lines/${line.itemId}`;
    return (
      <div className="flex flex-wrap gap-2">
        {has('in_stock') && <button type="button" disabled={busy} className={secondary}
          onClick={() => act.mutate({ path: `${path}/stock`, body: { stock: 'in_stock' } })}>In stock</button>}
        {has('own_stock') && <button type="button" disabled={busy} className={secondary} title="We have it ourselves — no supplier, no supplier payment"
          onClick={() => act.mutate({ path: `${path}/stock`, body: { stock: 'own_stock' } })}>
          <Warehouse className="h-3.5 w-3.5" /> Our warehouse
        </button>}
        {/* "Ordered from supplier" is now part of "Request supplier payment" on the line (LineSupplierPayment). */}
        {has('out_of_stock') && <button type="button" disabled={busy} className={danger}
          onClick={() => { if (window.confirm(`Mark "${line.name}" out of stock? The sales team will ask the customer to wait or take a refund.`)) act.mutate({ path: `${path}/stock`, body: { stock: 'out_of_stock' } }); }}>Out of stock</button>}
        {has('stock_undo') && <button type="button" disabled={busy} className={secondary} title="Undo this stock decision"
          onClick={() => { if (window.confirm(`Undo the stock decision on "${line.name}"? It goes back to New Order.`)) act.mutate({ path: `${path}/undo-stock`, body: {} }); }}>
          <Undo2 className="h-3.5 w-3.5" /> Undo
        </button>}
        {has('decision_undo') && <button type="button" disabled={busy} className={secondary} title="Until accounts acts on it"
          onClick={() => { if (window.confirm(`Undo the customer's decision on "${line.name}"?`)) act.mutate({ path: `${path}/undo-decision`, body: {} }); }}>
          <Undo2 className="h-3.5 w-3.5" /> Undo decision
        </button>}
        {has('wait') && <button type="button" disabled={busy} className={secondary}
          onClick={() => act.mutate({ path: `${path}/decision`, body: { decision: 'wait' } })}>Customer will wait</button>}
        {has('refund') && <button type="button" disabled={busy} className={danger}
          onClick={() => { if (window.confirm('The customer wants a refund for this item? Accounts will review it.')) act.mutate({ path: `${path}/decision`, body: { decision: 'refund' } }); }}>Customer wants refund</button>}
        {has('approve') && <button type="button" disabled={busy} className={primary}
          onClick={() => { if (window.confirm(`Approve the refund for "${line.name}"? It will be cancelled and the refund sent to the customer now.`)) act.mutate({ path: `${path}/refund`, body: { approve: true } }); }}>Approve refund</button>}
        {has('reject') && <button type="button" disabled={busy} className={secondary}
          onClick={() => { setNoteFor({ itemId: line.itemId, kind: 'reject' }); setNote(''); }}>Send back</button>}
      </div>
    );
  }

  return (
    <div className="space-y-5 text-sm">
      <PreOrderNote preOrder={o.preOrder} />
      {/* Where every product stands, left to right, with who moved it and when. */}
      <OrderJourney order={o} showFacts={false} />

      {/* Accounts sees the order read-only and decides on "Approvals". */}
      {asAccounts && (
        <p role="note" className="flex flex-wrap items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <Eye className="h-3.5 w-3.5" aria-hidden /> You&rsquo;re viewing as accounts — supplier details here are read-only (procurement records them).
          <Link href="/team/approvals" className="font-semibold underline">Approve or reject in Approvals</Link>
        </p>
      )}

      {/* The order number, to quote to a supplier or paste into search. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-gray-700">
          Order <EntityLink type="order" id={orderId} value={o.orderNumber} label="Order number" linkClassName="font-mono font-medium" />
        </p>
        {/* The summary the customer was emailed, to forward on WhatsApp (paid orders only). */}
        {(o.paymentStatus === 'paid' || o.paymentStatus === 'refunded') && <DownloadSummaryButton orderId={orderId} orderNumber={o.orderNumber} />}
      </div>

      {/* Customer + delivery */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Customer</p>
          <p className="text-gray-900">{o.customer.name}</p>
          <p className="text-gray-700">{o.customer.phone}</p>
          {o.customer.alternatePhone && <p className="text-gray-700">Alt: {o.customer.alternatePhone}</p>}
          {displayEmail(o.customer.email, { label: false }) && <p className="break-all text-gray-700">{o.customer.email}</p>}
        </div>
        {a && (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Deliver to</p>
            <p className="text-gray-700">
              {streetLines(a).join(', ')}<br />
              {[a.city, a.state, a.postalCode].filter(Boolean).join(', ')}
            </p>
          </div>
        )}
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Sold by</p>
          <p className="text-gray-900">{o.soldBy}</p>
          {o.collection && (o.collection.otherExtrasAdded ?? o.collection.extrasAdded) > 0 ? (
            // Order (at today's price) + other extra charges: the server's figures, never added here.
            <p className="text-gray-700">
              {rupees(o.collection.orderTotalNow ?? o.collection.orderTotal)} order + {rupees(o.collection.otherExtrasAdded ?? o.collection.extrasAdded)} extra = <strong>{rupees(o.collection.totalToCollect)}</strong>
              {' · '}{o.collection.balanceDue > 0 ? <span className="text-red-700">{rupees(o.collection.balanceDue)} still due</span> : 'all paid'}
            </p>
          ) : o.collection && (o.collection.priceChange ?? 0) > 0 ? (
            <p className="text-gray-700">
              <strong>{rupees(o.collection.totalToCollect)}</strong> (incl. {rupees(o.collection.priceChange ?? 0)} price change)
              {' · '}{o.collection.balanceDue > 0 ? <span className="text-red-700">{rupees(o.collection.balanceDue)} still due</span> : 'all paid'}
            </p>
          ) : (
            // Shipped before payment, or not paid for yet: never call it paid.
            o.paymentStatus === 'paid' || o.paymentStatus === 'refunded'
              ? <p className="text-gray-700">{rupees(o.totalAmount)} paid</p>
              : <p className="text-gray-700">{rupees(o.totalAmount)} · <span className="font-semibold text-red-700">not paid yet</span></p>
          )}
          {o.net && (
            <div className="mt-1 text-sm">
              <OrderNetSummary net={o.net} tone="staff" />
            </div>
          )}
          {o.payment?.razorpayPaymentId && (
            <p className="flex items-center gap-1 font-mono text-xs text-gray-500">
              <span className="break-all">{o.payment.razorpayPaymentId}</span>
              <CopyId value={o.payment.razorpayPaymentId} label="Payment ID" />
            </p>
          )}
        </div>
      </div>

      <LifeCycleCard orderId={orderId} />
      <OrderInstallerCard orderId={orderId} />

      <SaleHistory orderId={o.id} history={o.saleHistory} />

      {/* The real GST invoice (Zoho), uploaded and sent by Accounts after dispatch. Accounts / admin only. */}
      {(asAccounts || user?.role === 'admin') && <GstInvoiceCard orderId={orderId} />}

      {o.owesGoodie && (
        <p className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          <Gift className="h-4 w-4 shrink-0" /> This order includes a free gift. The supplier does not send it — admin sends it separately.
        </p>
      )}

      {/* Items */}
      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">Items</p>
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {o.lines.map((line) => (
            <li key={line.itemId} className="space-y-2 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-gray-900">
                    <ProductLink product={line.productId} variantId={line.variantId}>{line.name}{line.variantLabel ? ` — ${line.variantLabel}` : ''}</ProductLink>{' '}
                    <span className="font-normal text-gray-500">× {line.quantity}</span>
                  </p>
                  {priceOf.has(line.itemId) && <LinePrice line={priceOf.get(line.itemId)!} />}
                  {line.sku && (
                    <p className="flex items-center gap-1 text-xs text-gray-500">
                      SKU <span className="font-mono text-gray-700">{line.sku}</span>
                      <CopyId value={line.sku} label="SKU" />
                    </p>
                  )}
                  {line.supplierName && line.stage === 'with_supplier' && !line.split && <p className="text-xs text-gray-500">Supplier: {line.supplierName}</p>}
                  {line.paymentInitiatedAt && line.stage === 'to_ship' && (
                    <p className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
                      <CheckCircle2 className="h-3 w-3" /> Supplier payment initiated · {formatDateTimeIST(line.paymentInitiatedAt)}
                    </p>
                  )}
                </div>
                {line.stage && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STAGE_TONE[line.stage]}`}>{line.stageLabel}</span>}
              </div>
              {line.actions.length > 0 && lineButtons(line)}
              <LineSupplierPayment order={o} line={line} requests={supplierPayments.data?.requests ?? []} deals={supplierPayments.data?.deals ?? []} />
              {!(supplierPayments.data?.deals ?? []).some((d) => d.itemIds.includes(line.itemId)) && (
                <SupplierParts order={o} line={line} requests={supplierPayments.data?.requests ?? []} onDone={done} />
              )}
              {noteFor?.itemId === line.itemId && (
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/lines/${line.itemId}/refund`, body: { approve: false, note: note.trim() } }); }}>
                  <textarea className={input} rows={2} required maxLength={500} placeholder="Why are you sending it back? (sales will see this)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Reason" />
                  <div className="flex gap-2">
                    <button type="submit" disabled={busy || !note.trim()} className={primary}>Send back to sales</button>
                    <button type="button" className={secondary} onClick={() => setNoteFor(null)}>Cancel</button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
        {o.money && <OrderMoneySummary money={o.money} itemCount={o.lines.length} />}
      </div>

      {/* Changing an out-of-stock product, and every change made so far. */}
      <ProductChanges orderId={o.id} onChanged={() => queryClient.invalidateQueries({ queryKey: staffKeys.orders() })} />

      <ShipsFrom order={o} onDone={done} />

      <OrderOtherPayments order={o} requests={supplierPayments.data?.requests ?? []} canPayCourier={mayPayCourier} />

      {/* Supplier bills ("We owe suppliers") linked to this order — procurement / accounts / admin only (server-decided). */}
      <OrderSupplierBills bills={supplierPayments.data?.bills ?? []} listHref="/team/payments?tab=owe" />

      {/* Supplier credit about this order — procurement / accounts only (server-decided). */}
      <LinkedSupplierCredit orderId={o.id} />

      <OrderExtraCharges orderId={o.id} />

      {o.canDispatchOwn && (
        <OwnStockForm key={`own-${o.lines.map((l) => `${l.itemId}:${l.stage}`).join('|')}`} order={o} onShipped={shipped} onError={setError} />
      )}

      {/* Split across suppliers: each supplier part has its own dispatch (proof, courier, tracking). */}
      {o.lines.filter((l) => l.shipByPart && (l.supplierParts ?? []).some((p) => p.status === 'active' && (p.parcel || (p.unshipped ?? 0) > 0))).map((l) => (
        <PartDispatch key={`parts-${l.itemId}-${l.stage}`} order={o} line={l} onShipped={shipped} onError={setError} />
      ))}

      {o.canShip && (
        // Keyed on the lines' stages so the form starts fresh whenever the order moves.
        <ShipForm key={`${o.lines.map((l) => `${l.itemId}:${l.stage}`).join('|')}#${[...heldBack.keys()].join('|')}`}
          order={o} held={heldBack} heldPay={heldPay} onShipped={shipped} onError={setError} />
      )}

      {/* Parcels */}
      {o.parcels.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">Parcels</p>
          <ul className="space-y-3">
            {o.parcels.map((p) => { const photos = proofsOf(p); return (
              <li key={p.id} className="flex flex-col gap-3 rounded-lg border border-gray-200 p-3 sm:flex-row">
                {photos.length > 0 && (
                  <ul className="flex shrink-0 flex-wrap gap-2 sm:max-w-[15rem]" aria-label={`Proof for parcel ${p.sequence}`}>
                    {photos.map((ph, i) => (
                      <li key={ph.id}>
                        <a href={ph.url} target="_blank" rel="noopener noreferrer" title={ph.name || undefined}>
                          {ph.contentType === 'application/pdf' ? (
                            <span className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-lg border border-gray-200 bg-gray-50 text-xs text-gray-700">
                              <FileText className="h-6 w-6 text-red-700" /> PDF {photos.length > 1 ? i + 1 : ''}
                            </span>
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={ph.url} alt={`Dispatch photo ${i + 1} for parcel ${p.sequence}`} className="h-28 w-28 rounded-lg border border-gray-200 object-cover" loading="lazy" />
                          )}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium text-gray-900">
                    Parcel {p.sequence} · <span className={p.status === 'delivered' ? 'text-green-700' : p.status === 'lost' ? 'text-red-700' : 'text-sky-700'}>{p.status === 'shipped' ? 'In transit' : p.status[0].toUpperCase() + p.status.slice(1)}</span>
                  </p>
                  <TrackingIdDisplay className="text-gray-700" partner={p.courier} trackingNumber={p.trackingNumber} url={p.courierUrl} />
                  <p className="text-xs text-gray-500">{p.items.map((i) => `${i.name}${i.part ? ` (${i.part})` : ''} × ${i.quantity}`).join(', ')}</p>
                  <p className="text-xs text-gray-500">
                    {p.shippedAt && `Shipped ${formatDateTimeIST(p.shippedAt)}`}{p.deliveredAt && ` · Delivered ${formatDateTimeIST(p.deliveredAt)}`}
                  </p>
                  {p.status === 'shipped' && (
                    <ParcelEta parcel={p} saving={etaMutation.isPending}
                      onSave={(date, previousDate) => etaMutation.mutate({ shipmentId: p.id, date, previousDate })} />
                  )}
                  <ParcelOverdueReason orderId={orderId} parcel={p} />
                  <div className="flex flex-wrap gap-2 pt-1">
                    {o.canContactCustomer && o.customer.phone && p.status !== 'lost' && (
                      <a className={`${btn} bg-[#25D366] text-white hover:bg-[#1ebe5b]`} target="_blank" rel="noopener noreferrer"
                        href={`https://wa.me/${whatsappNumber(o.customer.phone)}?text=${encodeURIComponent(shippedMessage(o, p))}`}>
                        <MessageCircle className="h-3.5 w-3.5" /> Send to customer
                      </a>
                    )}
                    {photos.length > 0 && (
                      <button type="button" className={secondary}
                        onClick={() => shareProofs(photos, `Autobacs-${o.orderNumber}-parcel-${p.sequence}`).catch((e) => setError((e as Error).message))}>
                        <Share2 className="h-3.5 w-3.5" /> {photos.length > 1
                          ? `Share ${photos.length} ${photos.some((ph) => ph.contentType === 'application/pdf') ? 'files' : 'photos'}`
                          : 'Share photo'}
                      </button>
                    )}
                    {p.canEdit && editParcel !== p.id && (
                      // Waits for the partner list, so an older typed courier pre-fills as its partner.
                      <button type="button" className={secondary} title="While the parcel is in transit" disabled={partners.isLoading}
                        onClick={() => { setEditParcel(p.id); setParcelFix({ partner: partnerFromParcel(p, partnerOptions), tracking: p.trackingNumber }); setParcelFiles([]); setRemoveProofs([]); }}>
                        <Pencil className="h-3.5 w-3.5" /> Edit dispatch details
                      </button>
                    )}
                    {p.canMarkDelivered && (
                      <button type="button" disabled={busy} className={primary}
                        onClick={() => { if (window.confirm(`Mark parcel ${p.sequence} delivered? The customer will get the delivered email.`)) act.mutate({ path: '/delivered', body: { shipmentId: p.id } }); }}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Mark delivered
                      </button>
                    )}
                    {p.canUndoDelivered && (
                      <button type="button" disabled={busy} className={secondary}
                        onClick={() => { if (window.confirm(`Put parcel ${p.sequence} back in transit? Use this only if it was marked delivered by mistake. The customer keeps the email they already got; their loyalty points are not taken back, and no second points are given when it is delivered again.`)) act.mutate({ path: '/undo-delivered', body: { shipmentId: p.id } }); }}>
                        <Undo2 className="h-3.5 w-3.5" /> Undo delivered
                      </button>
                    )}
                  </div>
                  {(p.steps?.length ?? 0) > 0 && (
                    <ol className="space-y-0.5 border-l-2 border-sky-200 pl-2 pt-1" aria-label={`Updates for parcel ${p.sequence}`}>
                      {p.steps!.map((s, i) => (
                        <li key={`${s.at}-${i}`} className={`text-xs ${i === 0 ? 'font-medium text-gray-900' : 'text-gray-600'}`}>
                          {s.label}{s.note && ` · ${s.note}`}
                          <span className="font-normal text-gray-500"> — {formatDateTimeIST(s.at)}{s.by && ` · ${s.by}`}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  {p.canAddStep && (
                    <form className="flex flex-wrap items-center gap-2 pt-1" aria-label={`Update parcel ${p.sequence}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (stepFor?.parcelId !== p.id || !stepFor.status) return;
                        act.mutate({ path: `/parcels/${p.id}/steps`, body: { status: stepFor.status, note: stepFor.note.trim(), expectedSteps: p.stepCount ?? 0 } });
                      }}>
                      <select className={`${input} max-w-[11rem]`} aria-label={`Parcel ${p.sequence} status`}
                        value={stepFor?.parcelId === p.id ? stepFor.status : ''}
                        onChange={(e) => setStepFor({ parcelId: p.id, status: e.target.value as ParcelStepStatus | '', note: stepFor?.parcelId === p.id ? stepFor.note : '' })}>
                        <option value="">Update status…</option>
                        {PARCEL_STEP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      {stepFor?.parcelId === p.id && stepFor.status && (
                        <>
                          <input className={`${input} max-w-[14rem]`} maxLength={120} aria-label={`Parcel ${p.sequence} note`}
                            placeholder={stepFor.status === 'delivery_failed' ? 'Why? (e.g. customer not at home)' : 'Note (optional, e.g. city)'}
                            value={stepFor.note} onChange={(e) => setStepFor({ ...stepFor, note: e.target.value })} />
                          <button type="submit" disabled={busy} className={secondary}>Save update</button>
                        </>
                      )}
                    </form>
                  )}
                  {editParcel === p.id && (
                    <form className="space-y-2 pt-2" aria-label={`Edit dispatch details for parcel ${p.sequence}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const problem = partnerProblem(parcelFix.partner);
                        if (problem) { setError(problem); return; }
                        editParcelMutation.mutate(p.id);
                      }}>
                      <div className="grid max-w-md gap-2 sm:grid-cols-2">
                        <DeliveryPartnerField value={parcelFix.partner} onChange={(partner) => setParcelFix({ ...parcelFix, partner })}
                          options={partnerOptions} loading={partners.isLoading} inputClassName={input} />
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium text-gray-700">Tracking number</span>
                          <input className={input} maxLength={80} value={parcelFix.tracking} onChange={(e) => setParcelFix({ ...parcelFix, tracking: e.target.value })} />
                        </label>
                      </div>
                      {photos.length > 0 && (
                        <fieldset className="space-y-1">
                          <legend className="text-xs font-medium text-gray-700">Tick a photo to remove it</legend>
                          {photos.map((ph, i) => (
                            <label key={ph.id} className="flex items-center gap-2 text-sm text-gray-800">
                              <input type="checkbox" checked={removeProofs.includes(ph.id)} aria-label={`Remove proof ${i + 1}`}
                                onChange={(e) => setRemoveProofs(e.target.checked ? [...removeProofs, ph.id] : removeProofs.filter((x) => x !== ph.id))} />
                              <a href={ph.url} target="_blank" rel="noopener noreferrer" className={`text-blue-700 hover:underline ${removeProofs.includes(ph.id) ? 'line-through opacity-60' : ''}`}>
                                {ph.contentType === 'application/pdf' ? 'PDF' : 'Photo'} {i + 1}{ph.name ? ` — ${ph.name}` : ''}
                              </a>
                            </label>
                          ))}
                        </fieldset>
                      )}
                      <FilePicker files={parcelFiles} onChange={setParcelFiles} accept={PHOTO_OR_PDF}
                        max={Math.max(parcelFiles.length, Math.min(MAX_ATTACHMENTS, MAX_ATTACHMENTS_PER_RECORD - (photos.length - removeProofs.length)))}
                        label="Add photos or PDFs (optional)" icon={<Camera className="h-4 w-4" />} onError={setError} />
                      <div className="flex gap-2">
                        <button type="submit" disabled={editParcelMutation.isPending} className={primary}>Save</button>
                        <button type="button" className={secondary} onClick={() => setEditParcel(null)}>Cancel</button>
                      </div>
                    </form>
                  )}
                </div>
              </li>
            ); })}
          </ul>
        </div>
      )}

      {o.canSeeCustomerBank && <CustomerBankCard kind="order" id={o.id} />}

      {o.canRaiseReturn && <div><RaiseReturnButton orderId={o.id} /></div>}

      {/*
        Customer rating of our team: the seller's "Get rating link" for a delivered
        offline order, or the rating itself for heads/admins. Mounted only for
        delivered sales orders, so the list never fetches it per row — only this
        expanded card does, once. The server applies the real rules.
      */}
      {o.source === 'sales' && o.status === 'delivered' && <PanelOrderRating orderId={o.id} />}
      {/* One WhatsApp review request per delivered order; the sales team only (the button checks). */}
      {o.status === 'delivered' && <ReviewWhatsAppButton orderId={o.id} />}

      {/* Refunds */}
      {o.cancellations.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">Refunds</p>
          <ul className="space-y-2">
            {o.cancellations.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 p-3">
                <span className="text-gray-800">{c.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}</span>
                <span className={`text-xs font-medium ${c.refundStatus === 'failed' ? 'text-red-700' : 'text-gray-700'}`}>
                  {c.refundAmount != null && `${rupees(c.refundAmount)} · `}{REFUND_STATUS[c.refundStatus || ''] || c.refundStatus}
                </span>
                {c.refundFailure && <p className="w-full text-xs text-red-700">{c.refundFailure}</p>}
                {c.canSendRefund && (
                  <button type="button" className={primary} disabled={busy}
                    onClick={() => {
                      const amount = c.refundAmount != null ? `${rupees(c.refundAmount)} ` : '';
                      if (window.confirm(`Send the ${amount}refund to the customer now?`)) act.mutate({ path: `/refunds/${c.id}/send`, body: {} });
                    }}>
                    {c.refundStatus === 'failed' ? 'Retry refund' : 'Send refund'}
                  </button>
                )}
                {c.refundPaidBy && (
                  <p className="w-full text-xs text-gray-600">
                    Paid outside the website — {c.refundPaidBy.method.replace(/_/g, ' ')}{c.refundPaidBy.reference ? `, ref ${c.refundPaidBy.reference}` : ''}
                  </p>
                )}
                {/* Status by hand: only while money is still owed. Never beside "Refunded". */}
                {c.canMarkRefunded && (
                  <button type="button" className={secondary} disabled={busy}
                    onClick={() => setMarkPaid({ id: c.id, amount: c.refundAmount ?? 0, subject: c.items.map((i) => `${i.name} × ${i.quantity}`).join(', ') })}>
                    Mark as refunded
                  </button>
                )}
                {c.canMarkNotRefunded && (
                  <button type="button" className={secondary} disabled={busy}
                    onClick={() => {
                      const reason = window.prompt('Why was this not refunded after all? (it goes back to "refund not sent yet")')?.trim();
                      if (reason === undefined) return;
                      if (reason.length < 5) { setError('Write a short reason to mark this as not refunded.'); return; }
                      act.mutate({ path: `/refunds/${c.id}/mark-not-refunded`, body: { reason } });
                    }}>
                    Mark as not refunded
                  </button>
                )}
              </li>
            ))}
          </ul>
          {/*
            Asks Razorpay what has really gone back and records it — for a refund made by
            hand in the Razorpay dashboard. It never sends money. The website also runs
            this check by itself every 30 minutes; the button is for "I just refunded it".
          */}
          {markPaid && (
            <OfflineRefundDialog
              open
              allowNotify={false}
              subject={markPaid.subject}
              maxAmount={markPaid.amount}
              onClose={() => setMarkPaid(null)}
              onSubmit={async ({ offlineMethod, reference, paidAt, amount }) => {
                done(await apiClient.post<OrderResponse>(
                  `/staff/work/orders/${orderId}/refunds/${markPaid.id}/mark-refunded`,
                  { offlineMethod, reference, paidAt, amount },
                ));
                showActionMessage({
                  id: `order-refund:${orderId}:${markPaid.id}`, title: `Refund recorded for order ${o.orderNumber}`,
                  detail: `${rupees(amount ?? markPaid.amount)} for ${markPaid.subject}, paid outside the website. No money was sent now.`,
                });
                setMarkPaid(null);
              }}
            />
          )}
          {o.canCheckRazorpay && (
            <div className="mt-2 max-w-xs">
              <CheckRazorpayButton orderId={o.id} disabled={busy} onChanged={refreshAfterCheck} />
            </div>
          )}
        </div>
      )}

      {/*
        Accounts: money sent back on this live order — delivery fee refunds and price
        corrections. Raise → approve (someone else in Accounts, or the admin, at any
        amount) → record the payout. The server decides.
      */}
      {asAccounts && (
        <OrderPriceCorrections
          orderId={o.id}
          onChanged={() => {
            queryClient.invalidateQueries({ queryKey: staffKeys.workOrder(orderId) });
            refreshAfterCheck();
          }}
        />
      )}

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {/* History */}
      {o.history.length > 0 && (
        <details className="rounded-lg border border-gray-200">
          <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium uppercase tracking-wide text-gray-500">History</summary>
          <ol className="space-y-2 border-t border-gray-100 p-3">
            {o.history.map((h, i) => (
              <li key={i} className="text-xs text-gray-700">
                <span className="text-gray-500">{formatDateTimeIST(h.at)}</span> — <span className="font-medium">{h.action}</span>
                {h.item && ` · ${h.item}`}{h.note && ` · ${h.note}`}
                <span className="text-gray-500"> · {h.by}{h.team && ` (${h.team})`}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

/**
 * Procurement (or admin): the supplier's photo (+ courier and tracking) → the chosen items
 * are shipped. Starts with every item ticked — "ship all" — since one box is the common
 * case; untick to send part now. Items not stock-checked yet may go too: the server
 * records them in stock. Out-of-stock and refunded items never show here.
 */
function ShipForm({ order, held, heldPay, onShipped, onError }: { order: WorkOrder; held: Map<string, string>; heldPay?: Map<string, { id: string; number: string }>; onShipped: (r: OrderResponse) => void; onError: (m: string) => void }) {
  // A split item waiting for some supplier parts has no 'ship' action, but is listed (not tickable) with why.
  const offered = order.lines.filter((l) => (l.actions.includes('ship') || (l.partsWaiting && held.has(l.itemId))) && l.unshipped > 0);
  // Ready to go now; the rest wait for their supplier balance (shown, not tickable).
  const shippable = offered.filter((l) => !held.has(l.itemId));
  const waiting = offered.filter((l) => held.has(l.itemId));
  const [selected, setSelected] = useState<string[]>(shippable.map((l) => l.itemId));
  const [files, setFiles] = useState<File[]>([]);
  const [partner, setPartner] = useState<DeliveryPartnerValue>(EMPTY_PARTNER);
  const [tracking, setTracking] = useState('');
  const [busy, setBusy] = useState(false);
  const partners = useDeliveryPartners();
  const allChosen = shippable.every((l) => selected.includes(l.itemId));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!files.length) { onError('Add a photo of the parcel, the courier receipt, or the supplier\'s screenshot.'); return; }
    if (!selected.length) { onError('Choose at least one item in this parcel.'); return; }
    const problem = partnerProblem(partner);
    if (problem) { onError(problem); return; }
    setBusy(true);
    try {
      const form = new FormData();
      for (const f of files) form.append('photo', f, f.name); // big photos were shrunk as they were added
      form.append('itemIds', JSON.stringify(selected));
      appendPartner(form, partner, partners.data ?? []);
      if (tracking.trim()) form.append('trackingNumber', tracking.trim());
      onShipped(await postForm<OrderResponse>(`/staff/work/orders/${order.id}/ship`, form));
      setFiles([]); setPartner(EMPTY_PARTNER); setTracking('');
    } catch (err) {
      onError(errorMessage(err, 'Could not upload the proof. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  if (!offered.length) return null;
  const heldNote = waiting.length > 0 && (
    <ul className="space-y-0.5 text-xs text-amber-900" aria-label="Waiting for the supplier balance">
      {waiting.map((l) => (
        <li key={l.itemId}>{l.name}{l.variantLabel ? ` — ${l.variantLabel}` : ''}: {held.get(l.itemId)}{heldPay?.get(l.itemId) && <> (<EntityLink type="payment" id={heldPay.get(l.itemId)!.id} value={heldPay.get(l.itemId)!.number} label="Payment number" copy={false} newTab />)</>} — ship once it is paid.</li>
      ))}
    </ul>
  );
  if (!shippable.length) {
    return (
      <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-4">
        <p className="flex items-center gap-2 font-semibold text-gray-900"><Truck className="h-4 w-4" /> Ready to dispatch — from the supplier</p>
        {heldNote}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
      <p className="flex items-center gap-2 font-semibold text-gray-900"><Truck className="h-4 w-4" /> Ready to dispatch — from the supplier</p>
      <p className="text-xs text-gray-600">Add the supplier&apos;s photo or the courier receipt and it is marked dispatched. Items from our own warehouse: press &ldquo;Our warehouse&rdquo; on the item instead.</p>
      {heldNote}
      {shippable.length > 1 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-xs font-medium text-gray-700">Items in this parcel</legend>
          <label className="flex items-center gap-2 border-b border-blue-100 pb-1 text-sm font-medium text-gray-900">
            <input type="checkbox" checked={allChosen}
              onChange={(e) => setSelected(e.target.checked ? shippable.map((l) => l.itemId) : [])} />
            All items
          </label>
          {shippable.map((l) => (
            <label key={l.itemId} className="flex items-center gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={selected.includes(l.itemId)}
                onChange={(e) => setSelected(e.target.checked ? [...selected, l.itemId] : selected.filter((x) => x !== l.itemId))} />
              <span>
                {l.name}{l.variantLabel ? ` — ${l.variantLabel}` : ''} × {l.unshipped}
                {l.stage === 'stock_check' && <span className="ml-1 text-xs text-gray-500">(not stock-checked — will be marked in stock)</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div>
        <p className="mb-1 text-xs font-medium text-gray-700">Photos of the parcel / courier receipt, or the supplier&apos;s screenshots</p>
        <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF}
          label="Add photo or PDF" inputLabel="Dispatch photo" icon={<Camera className="h-4 w-4" />} onError={onError} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <DeliveryPartnerField value={partner} onChange={setPartner} options={partners.data ?? []}
          loading={partners.isLoading} label="Delivery partner (if known)" inputClassName={input} />
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-700">Tracking number (if on the photo)</span>
          <input className={input} maxLength={80} value={tracking} onChange={(e) => setTracking(e.target.value)} />
        </label>
      </div>
      <button type="submit" disabled={busy || !files.length || !selected.length} className={primary}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {shippable.length > 1 && allChosen ? 'Upload proof & ship all items'
          : shippable.length > 1 ? `Upload proof & ship ${selected.length} of ${shippable.length} items` : 'Upload proof & mark shipped'}
      </button>
    </form>
  );
}

type WorkLine = WorkOrder['lines'][number];
type ActivePart = NonNullable<WorkLine['supplierParts']>[number];

/**
 * An item bought from two or more suppliers: each supplier ships its own part, so each
 * part gets its own "Ready to dispatch" — the supplier's proof, courier and tracking
 * number — and its own parcel. The item reads shipped once every part has gone.
 */
function PartDispatch({ order, line, onShipped, onError }: { order: WorkOrder; line: WorkLine; onShipped: (r: OrderResponse) => void; onError: (m: string) => void }) {
  const active = (line.supplierParts ?? []).filter((p) => p.status === 'active');
  const shipped = active.filter((p) => p.parcel).length;
  const mayShip = line.actions.includes('ship_part');
  const title = `${line.name}${line.variantLabel ? ` — ${line.variantLabel}` : ''}`;
  return (
    <section aria-label={`Dispatch by supplier part: ${title}`} className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold text-gray-900"><Truck className="h-4 w-4" /> Ready to dispatch — each supplier part separately</p>
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-gray-700 ring-1 ring-gray-200">{shipped} of {active.length} parts shipped</span>
      </div>
      <p className="text-xs text-gray-600">{title} comes from {active.length} suppliers. Upload each supplier&apos;s proof and tracking number when their part leaves.</p>
      <ul className="space-y-2">
        {active.map((p) => (
          <li key={p.id} className="rounded-lg border border-gray-200 bg-white p-3">
            <PartDispatchRow order={order} line={line} part={p} mayShip={mayShip} onShipped={onShipped} onError={onError} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function PartDispatchRow({ order, line, part, mayShip, onShipped, onError }: { order: WorkOrder; line: WorkLine; part: ActivePart; mayShip: boolean; onShipped: (r: OrderResponse) => void; onError: (m: string) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [partner, setPartner] = useState<DeliveryPartnerValue>(EMPTY_PARTNER);
  const [tracking, setTracking] = useState('');
  const [busy, setBusy] = useState(false);
  const partners = useDeliveryPartners();
  const name = `Part ${part.partNo ?? ''}${part.what ? ` · ${part.what}` : ''}`;
  const from = part.supplierName ? ` from ${part.supplierName}` : '';
  const head = <p className="text-sm font-medium text-gray-900">{name}<span className="font-normal text-gray-600">{from}</span></p>;

  if (part.parcel) {
    const p = part.parcel;
    return (
      <div className="space-y-0.5">
        {head}
        <p className="flex flex-wrap items-center gap-1 text-xs text-green-800">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {p.status === 'delivered' ? 'Delivered' : p.status === 'packed' ? 'Packed' : 'Shipped'} · Parcel {p.sequence}
          {p.courier && <> · {p.courier}</>}
          {p.trackingNumber ? <> · {p.trackingNumber}</> : <> · no tracking number yet</>}
        </p>
        <p className="text-xs text-gray-500">To change the courier or tracking number, edit Parcel {p.sequence} under Parcels.</p>
      </div>
    );
  }
  if (part.state !== 'ordered') {
    return (
      <div className="space-y-0.5">
        {head}
        <p className="text-xs text-amber-900">
          {part.state === 'payment_pending' ? `Supplier payment ${part.paymentRef || ''} not paid yet` : 'Not ordered from the supplier yet'} — ship this part once it is paid.
        </p>
      </div>
    );
  }
  if (!mayShip) {
    return <div className="space-y-0.5">{head}<p className="text-xs text-gray-600">Ordered — waiting for the supplier to dispatch.</p></div>;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!files.length) { onError('Add a photo of the parcel, the courier receipt, or the supplier\'s screenshot.'); return; }
    const problem = partnerProblem(partner);
    if (problem) { onError(problem); return; }
    setBusy(true);
    try {
      const form = new FormData();
      for (const f of files) form.append('photo', f, f.name);
      form.append('itemIds', JSON.stringify([line.itemId]));
      form.append('partId', part.id);
      appendPartner(form, partner, partners.data ?? []);
      if (tracking.trim()) form.append('trackingNumber', tracking.trim());
      onShipped(await postForm<OrderResponse>(`/staff/work/orders/${order.id}/ship`, form));
      setFiles([]); setPartner(EMPTY_PARTNER); setTracking('');
    } catch (err) {
      onError(errorMessage(err, 'Could not upload the proof. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2" aria-label={`Dispatch ${name}`}>
      {head}
      <div>
        <p className="mb-1 text-xs font-medium text-gray-700">Photos of this part&apos;s parcel / courier receipt, or the supplier&apos;s screenshots</p>
        <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF}
          label="Add photo or PDF" inputLabel={`Dispatch photo for part ${part.partNo ?? ''}`} icon={<Camera className="h-4 w-4" />} onError={onError} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <DeliveryPartnerField value={partner} onChange={setPartner} options={partners.data ?? []}
          loading={partners.isLoading} label="Delivery partner (if known)" inputClassName={input} />
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-700">Tracking number (if on the photo)</span>
          <input className={input} maxLength={80} value={tracking} onChange={(e) => setTracking(e.target.value)} />
        </label>
      </div>
      <button type="submit" disabled={busy || !files.length} className={primary}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Upload proof &amp; mark part {part.partNo ?? ''} shipped
      </button>
    </form>
  );
}

/**
 * Procurement (or admin): items from our own warehouse. No supplier, so no supplier
 * payment: the courier and tracking number (and, if wanted, a photo of the packed
 * parcel) and the chosen items are dispatched — operations follows them from there.
 * Starts with every "Our Warehouse" item ticked, like the supplier form.
 */
function OwnStockForm({ order, onShipped, onError }: { order: WorkOrder; onShipped: (r: OrderResponse) => void; onError: (m: string) => void }) {
  const ours = order.lines.filter((l) => l.actions.includes('dispatch_own') && l.unshipped > 0);
  const [selected, setSelected] = useState<string[]>(ours.map((l) => l.itemId));
  const [files, setFiles] = useState<File[]>([]);
  const [partner, setPartner] = useState<DeliveryPartnerValue>(EMPTY_PARTNER);
  const [tracking, setTracking] = useState('');
  const [busy, setBusy] = useState(false);
  const partners = useDeliveryPartners();
  const allChosen = ours.every((l) => selected.includes(l.itemId));
  const ready = !partnerProblem(partner, { required: true }) && !!tracking.trim() && selected.length > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = partnerProblem(partner, { required: true });
    if (problem) { onError(problem); return; }
    if (!tracking.trim()) { onError('Enter the tracking number.'); return; }
    if (!selected.length) { onError('Choose at least one item in this parcel.'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      appendPartner(form, partner, partners.data ?? []);
      form.append('trackingNumber', tracking.trim());
      form.append('itemIds', JSON.stringify(selected));
      for (const f of files) form.append('photo', f, f.name);
      onShipped(await postForm<OrderResponse>(`/staff/work/orders/${order.id}/dispatch-own`, form));
    } catch (err) {
      onError(errorMessage(err, 'Could not dispatch. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  if (!ours.length) return null;
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-teal-200 bg-teal-50/40 p-4" aria-label="Dispatch from our warehouse">
      <p className="flex items-center gap-2 font-semibold text-gray-900"><Warehouse className="h-4 w-4" /> Dispatch from our warehouse</p>
      <p className="text-xs text-gray-600">Our own stock: no supplier and no supplier payment. Add the delivery partner and tracking number — Operations follows it to delivery.</p>
      {order.owesGoodie && <p className="text-xs text-amber-900">Put the free gift in this box — it is recorded as sent with it.</p>}
      {ours.length > 1 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-xs font-medium text-gray-700">Items in this parcel</legend>
          <label className="flex items-center gap-2 border-b border-teal-100 pb-1 text-sm font-medium text-gray-900">
            <input type="checkbox" checked={allChosen}
              onChange={(e) => setSelected(e.target.checked ? ours.map((l) => l.itemId) : [])} />
            All items
          </label>
          {ours.map((l) => (
            <label key={l.itemId} className="flex items-center gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={selected.includes(l.itemId)}
                onChange={(e) => setSelected(e.target.checked ? [...selected, l.itemId] : selected.filter((x) => x !== l.itemId))} />
              <span>{l.name}{l.variantLabel ? ` — ${l.variantLabel}` : ''} × {l.unshipped}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <DeliveryPartnerField value={partner} onChange={setPartner} options={partners.data ?? []}
          loading={partners.isLoading} required inputClassName={input} />
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-700">Tracking number</span>
          <input className={input} required maxLength={80} value={tracking} onChange={(e) => setTracking(e.target.value)} />
        </label>
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-gray-700">Photos of the packed parcel (optional)</p>
        <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF}
          label="Add photo or PDF" inputLabel="Parcel photo (optional)" icon={<Camera className="h-4 w-4" />} onError={onError} />
      </div>
      <button type="submit" disabled={busy || !ready} className={primary}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {ours.length > 1 && allChosen ? 'Dispatch all items'
          : ours.length > 1 ? `Dispatch ${selected.length} of ${ours.length} items` : 'Dispatch'}
      </button>
    </form>
  );
}
