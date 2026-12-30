'use client';

import { useContext, useState } from 'react';
import Link from 'next/link';
import AuthContext from '@/context/AuthContext';
import { extraChargeHref, viewerOf } from '@/lib/entityLinks';
import { FOCUS_RING } from '@/lib/useFocusTarget';
import EntityLink from '@/components/ui/EntityLink';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { extraMessage, type ExtraAction } from '@/components/payments/actionMessages';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, FileDown, Image as ImageIcon, Link2, Paperclip } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import FilePicker from '@/components/payments/FilePicker';
import { postForm } from '@/components/payments/api';
import { useSlipReader } from '@/components/payments/slipReader';
import SlipReadStatus, { SlipFieldTag } from '@/components/payments/SlipReadStatus';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { extraKeys, extraTabOf, extraUrl, proofHref, receiptHref, toneOf, type ExtraCharge, type OrderLine } from './api';
import RecordReceivedForm from './RecordReceivedForm';
import { DateField } from '@/components/ui/DateField';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-700`;
const secondary = `${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;
const danger = `${btn} border border-red-300 bg-white text-red-700 hover:bg-red-50`;
const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

type Panel = null | 'edit' | 'editReceived' | 'priceChange' | 'bank' | 'offline' | 'void';
const PAID_VIA: Record<string, string> = { bank_transfer: 'bank transfer', razorpay: 'Razorpay', received_outside: 'the customer directly (outside the website)' };
const todayIso = () => new Date().toISOString().slice(0, 10);

/** One extra charge and whatever this person may do to it next. The server decides what `can` says. */
export default function ExtraChargeCard({ extra, showOrder = false, focused = false, items }: {
  extra: ExtraCharge; showOrder?: boolean; focused?: boolean;
  /** The order's product lines, for changing which product a price change is for. */
  items?: OrderLine[];
}) {
  const queryClient = useQueryClient();
  // On an order page: "Extra 1 · ₹500" opens it in the Extra charges list (when this
  // person has that page). On that list itself it is already where it is handled.
  const viewer = viewerOf(useContext(AuthContext)?.user);
  const listHref = showOrder ? null : extraChargeHref(viewer, extra.id, extraTabOf(extra));
  const [panel, setPanel] = useState<Panel>(null);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState(String(extra.amount));
  const [reason, setReason] = useState(extra.reason);
  const [editReason, setEditReason] = useState('');
  const [utr, setUtr] = useState('');
  const [paidOn, setPaidOn] = useState(todayIso);
  const [files, setFiles] = useState<File[]>([]);
  const [offlineMethod, setOfflineMethod] = useState('bank_transfer');
  const [lineId, setLineId] = useState(extra.received?.item?.lineId || '');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  // The customer's receipt is read as it is attached; the boxes fill in to be checked.
  const slip = useSlipReader({
    files,
    expectedAmount: extra.amount,
    onRead: (f) => {
      if (f.reference) setUtr((now) => now.trim() || f.reference);
      if (f.date && f.date <= todayIso()) setPaidOn(f.date);
    },
  });

  const refresh = () => {
    setError('');
    setPanel(null);
    queryClient.invalidateQueries({ queryKey: extraKeys.all });
    queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
  };
  const run = useMutation({
    mutationFn: ({ send }: { action: ExtraAction; send: () => Promise<unknown>; note?: string }) => send(),
    onSuccess: (res, { action, note: why }) => {
      // The server's own record: a Razorpay refund may be finished or still on its way.
      const saved = (res as { extra?: ExtraCharge } | undefined)?.extra;
      showActionMessage(extraMessage(action, saved ?? extra, why));
      refresh();
    },
    onError: (e) => setError(errorMessage(e, 'That did not work. Please try again.')),
  });
  const post = (action: ExtraAction, body: { note?: string; reason?: string; [k: string]: unknown } = {}) => run.mutate({
    action, note: body.note ?? body.reason, send: () => apiClient.post(extraUrl(extra.id, action), body),
  });
  const busy = run.isPending;
  const can = extra.can;

  const recordBank = (e: React.FormEvent) => {
    e.preventDefault();
    if (!files.length) { setError('Add the payment screenshot or receipt from the customer.'); return; }
    const form = new FormData();
    form.append('amount', String(extra.amount));
    form.append('reference', utr.trim());
    form.append('paidOn', paidOn);
    if (note.trim()) form.append('note', note.trim());
    if (slip.token) form.append('slipRead', slip.token);
    files.forEach((f) => form.append('proof', f));
    run.mutate({ action: 'bank-transfer', send: () => postForm(extraUrl(extra.id, 'bank-transfer'), form) });
  };
  // A paid extra the customer had already paid for: show it as the product's new price.
  const isPriceChange = !!extra.received && extra.paidVia !== 'received_outside';
  const lines = items || [];
  const madePriceChange = isPriceChange ? [...(extra.history || [])].reverse().find((h) => h.action === 'price_change') : undefined;
  const makePriceChange = (e: React.FormEvent) => {
    e.preventDefault();
    if (lines.length > 1 && !lineId) { setError('Choose which product\'s price changed.'); return; }
    post('price-change', lines.length > 1 ? { item: lineId } : {});
  };
  const refundRazorpay = () => {
    if (window.confirm(`Send ${rupees(extra.amount)} back to the customer through Razorpay?`)) post('refund');
  };

  return (
    <li data-focus-id={extra.id} aria-current={focused ? 'true' : undefined}
      className={`space-y-2 rounded-lg border border-gray-200 bg-white p-3 ${focused ? FOCUS_RING : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900">
            {showOrder && <><EntityLink type="order" id={extra.orderId} value={extra.orderNumber} label="Order number" /> · </>}
            {listHref ? (
              <Link href={listHref} title="Open in Extra charges" className="text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">
                Extra {extra.sequence} · {rupees(extra.amount)}
              </Link>
            ) : <>Extra {extra.sequence} · {rupees(extra.amount)}</>}
          </p>
          {showOrder && (
            <p className="text-xs text-gray-500">{extra.customer.name}{extra.customer.city ? ` · ${extra.customer.city}` : ''}{extra.salesPerson ? ` · sold by ${extra.salesPerson}` : ''}</p>
          )}
          <p className="mt-1 whitespace-pre-line text-sm text-gray-700">{extra.reason}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${toneOf(extra.statusLabel)}`}>{extra.statusLabel}</span>
      </div>

      <ul className="space-y-0.5 text-xs text-gray-500">
        {extra.received && (
          <li className="text-gray-700">
            {extra.received.purposeLabel}
            {extra.received.item?.name ? ` · ${extra.received.item.name}` : ''}
            {extra.received.gst > 0
              ? ` · ${rupees(extra.received.taxable)} + GST ${Math.round(extra.received.gstRate * 100)}% ${rupees(extra.received.gst)}`
              : ' · no GST'}
          </li>
        )}
        {extra.received && !isPriceChange ? (
          <li>Added by {extra.requestedBy} · {formatDateTimeIST(extra.requestedAt)} · customer paid on {new Date(extra.received.on).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}{extra.received.reference ? ` · UTR ${extra.received.reference}` : ''}</li>
        ) : (
          <li>Asked by {extra.requestedBy} · {formatDateTimeIST(extra.requestedAt)} · customer confirmed</li>
        )}
        {extra.edited && <li className="text-gray-700">Edited by {extra.edited.by || 'staff'} · {formatDateTimeIST(extra.edited.at)}</li>}
        {extra.voided && <li className="text-gray-700">Voided by {extra.voided.by}{extra.voided.at ? ` · ${formatDateTimeIST(extra.voided.at)}` : ''} — {extra.voided.reason}</li>}
        {extra.decidedAt && (
          <li>{extra.status === 'rejected' ? 'Rejected' : 'Approved'} by {extra.decidedBy} · {formatDateTimeIST(extra.decidedAt)}{extra.decisionNote ? ` — ${extra.decisionNote}` : ''}</li>
        )}
        {extra.paidAt && (!extra.received || isPriceChange) && <li>Paid {formatDateTimeIST(extra.paidAt)} by {PAID_VIA[extra.paidVia || ''] || 'Razorpay'}</li>}
        {madePriceChange && <li className="text-gray-700">Made a price change by {madePriceChange.by || 'staff'} · {formatDateTimeIST(madePriceChange.at)}</li>}
        {extra.refund?.dueReason && <li>Refund: {extra.refund.dueReason}</li>}
        {extra.refund?.failureReason && <li className="text-red-700">{extra.refund.failureReason}</li>}
        {extra.refund?.status === 'completed' && <li>Refunded {extra.refund.completedAt ? formatDateTimeIST(extra.refund.completedAt) : ''}{extra.refund.reference ? ` · ${extra.refund.reference}` : ''}</li>}
      </ul>

      {!!extra.received?.proof.length && (
        <div className="flex flex-wrap gap-2">
          {extra.received.proof.map((f, i) => (
            <a key={f.id} href={proofHref(extra.id, f.id)} target="_blank" rel="noopener noreferrer" className={secondary}>
              <ImageIcon className="h-3.5 w-3.5" /> {extra.received!.proof.length > 1 ? `Screenshot ${i + 1}` : 'View screenshot'}
            </a>
          ))}
        </div>
      )}

      {extra.payUrl && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-2 text-xs text-blue-900">
          <Link2 className="h-3.5 w-3.5" /><span className="break-all">{extra.payUrl}</span>
          <button type="button" className={secondary} onClick={() => { navigator.clipboard?.writeText(extra.payUrl as string); setCopied(true); }}>
            <Copy className="h-3 w-3" /> {copied ? 'Copied' : 'Copy'}
          </button>
          {extra.payBy && <span>Valid until {formatDateTimeIST(extra.payBy)}</span>}
        </p>
      )}

      {can.decide && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-2">
          <textarea className={input} rows={2} maxLength={500} placeholder="Note for GTM (needed if you reject)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note for GTM" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={primary} onClick={() => post('approve', { note: note.trim() })}>Approve {rupees(extra.amount)}</button>
            <button type="button" disabled={busy || note.trim().length < 3} className={danger} onClick={() => post('reject', { note: note.trim() })}>Reject</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {can.sendLink && <button type="button" disabled={busy} className={primary} onClick={() => post('payment-link')}>Send Razorpay link</button>}
        {can.recordBank && <button type="button" disabled={busy} className={secondary} onClick={() => setPanel('bank')}>Customer paid by bank</button>}
        {can.edit && <button type="button" disabled={busy} className={secondary} onClick={() => setPanel('edit')}>Edit</button>}
        {can.cancel && <button type="button" disabled={busy} className={danger} onClick={() => { if (window.confirm('Cancel this extra charge?')) post('cancel'); }}>Cancel</button>}
        {can.refund && extra.paidVia === 'razorpay' && <button type="button" disabled={busy} className={danger} onClick={refundRazorpay}>Refund by Razorpay</button>}
        {can.refund && <button type="button" disabled={busy} className={secondary} onClick={() => setPanel('offline')}>Record refund paid outside</button>}
        {extra.status === 'paid' && <a className={secondary} href={receiptHref(extra.id)}><FileDown className="h-3.5 w-3.5" /> Receipt</a>}
        {can.editReceived && <button type="button" disabled={busy} className={secondary} onClick={() => setPanel(panel === 'editReceived' ? null : 'editReceived')}>Edit</button>}
        {can.makePriceChange && (!isPriceChange || lines.length > 1) && (
          <button type="button" disabled={busy} className={secondary} onClick={() => setPanel(panel === 'priceChange' ? null : 'priceChange')}>
            {isPriceChange ? 'Change product' : 'Make it a price change'}
          </button>
        )}
        {can.void && <button type="button" disabled={busy} className={danger} onClick={() => setPanel('void')}>Void (entry was wrong)</button>}
      </div>

      {panel === 'edit' && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run.mutate({ action: 'edit', send: () => apiClient.put(extraUrl(extra.id), { amount: Number(amount), reason: reason.trim(), editReason: editReason.trim() }) }); }}>
          <input className={input} type="number" min={1} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount in rupees" />
          <textarea className={input} rows={2} required minLength={5} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" />
          <input className={input} required minLength={3} maxLength={500} value={editReason} onChange={(e) => setEditReason(e.target.value)}
            aria-label="Why you are changing it" placeholder="Why you are changing it (kept in the history)" />
          <button type="submit" disabled={busy} className={primary}>Save</button>
        </form>
      )}
      {panel === 'editReceived' && (
        <RecordReceivedForm orderId={extra.orderId} items={items} editing={extra} onClose={() => setPanel(null)} />
      )}
      {panel === 'priceChange' && (
        <form className="space-y-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900" onSubmit={makePriceChange} aria-label="Make this extra a price change">
          <p>
            {isPriceChange ? 'Move this price change to another product.' : (
              <>The customer had already paid this {rupees(extra.amount)}. It will stop showing as an extra and the product will show at its
                new price, with 18% GST inside the {rupees(extra.amount)}. It counts in margin and Roav Points. The payment, receipt and refund stay as they are.</>
            )}
          </p>
          {lines.length > 1 && (
            <select className={input} required value={lineId} onChange={(e) => setLineId(e.target.value)} aria-label="Which product's price changed">
              <option value="">Choose the product…</option>
              {lines.map((l) => <option key={l.lineId} value={l.lineId}>{l.name || 'Product'} — {rupees(l.price)}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</option>)}
            </select>
          )}
          <button type="submit" disabled={busy} className={primary}>{isPriceChange ? 'Save' : `Yes, make ${rupees(extra.amount)} a price change`}</button>
        </form>
      )}
      {panel === 'bank' && (
        <form className="space-y-2" onSubmit={recordBank} aria-label="Record bank transfer for this extra">
          <input className={input} required placeholder="UTR / bank reference" value={utr} onChange={(e) => setUtr(e.target.value)} aria-label="UTR" />
          <SlipFieldTag source={slip.tag('reference', utr)} />
          <DateField className={input} required value={paidOn} onChange={(v) => setPaidOn(v)} aria-label="Date the customer paid" />
          <SlipFieldTag source={slip.tag('date', paidOn)} />
          <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF} label="Attach receipt (PDF or photo)" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
          <SlipReadStatus slip={slip} />
          <button type="submit" disabled={busy} className={primary}>Send to Accounts to check — {rupees(extra.amount)}</button>
        </form>
      )}
      {panel === 'offline' && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); post('refund', { method: 'offline', offlineMethod, reference: utr.trim() }); }}>
          <select className={input} value={offlineMethod} onChange={(e) => setOfflineMethod(e.target.value)} aria-label="How the money went back">
            <option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="other">Other</option>
          </select>
          <input className={input} required minLength={3} placeholder="UTR, cheque or receipt number" value={utr} onChange={(e) => setUtr(e.target.value)} aria-label="Refund reference" />
          <button type="submit" disabled={busy} className={danger}>Record refund of {rupees(extra.amount)}</button>
        </form>
      )}
      {panel === 'void' && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); post('void', { reason: note.trim() }); }} aria-label="Void this entry">
          <textarea className={input} rows={2} required minLength={5} maxLength={500} placeholder="Why is this entry wrong?" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Why this entry is wrong" />
          <button type="submit" disabled={busy || note.trim().length < 5} className={danger}>Void {rupees(extra.amount)} — it no longer counts</button>
        </form>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
    </li>
  );
}
