'use client';

import { useEffect, useRef, useState } from 'react';
import { Landmark, Loader2, Paperclip } from 'lucide-react';
import FilePicker from '@/components/payments/FilePicker';
import { postForm } from '@/components/payments/api';
import { useSlipReader } from '@/components/payments/slipReader';
import SlipReadStatus, { SlipFieldTag } from '@/components/payments/SlipReadStatus';
import { acceptsFile, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, mb, PHOTO_OR_PDF } from '@/lib/attachments';
import { errorMessage, rupees, type SalesOrder } from './types';
import { DateField } from '@/components/ui/DateField';
import { MAX_PAYMENT_ROWS, PaymentRowsEditor, rowsProblem, toPayload, type PaymentRowInput } from '@/components/payments/PaymentRows';

/** Same as the server's MAX_TRANSFER_FILES (services/bankTransferService.js). */
export const MAX_TRANSFER_FILES = MAX_ATTACHMENTS;

/** Today as YYYY-MM-DD in the browser's (the salesman's) own calendar. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The customer already paid into our account — bank transfer, or GPay / UPI to
 * our QR (that money lands in the same bank account and has a UTR too). The
 * salesman attaches the customer's receipt: a screenshot or a PDF.
 *
 * Recording it does NOT mark the order paid: the server cancels the payment
 * links (so the customer cannot pay twice) and accounts confirms once the money
 * is in the bank. The amount is always the full order total; the server checks
 * it again. A customer who paid in pieces (₹1,00,000 by NEFT, then ₹85,000 by
 * UPI) gets one row per piece — "Add another payment" — adding up to the total.
 *
 * `open` / `onOpenChange` let the page open it from "How will the customer pay?"
 * — the salesman holding a receipt looks there first. `initialFiles` is a
 * receipt they already chose there (dropped into the QR box by mistake): it is
 * attached as soon as the form opens, after the same type and size checks.
 */
export default function BankTransferForm({ order, onDone, open, onOpenChange, showButton = true, initialFiles }: {
  order: Pick<SalesOrder, 'id' | 'orderNumber' | 'totalAmount'>;
  onDone: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** False when the page already offers "Customer already paid" higher up. */
  showButton?: boolean;
  /** Files to attach when the form opens (each still checked here and on the server). */
  initialFiles?: File[];
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const openForm = open ?? ownOpen;
  const setOpenForm = (next: boolean) => { setOwnOpen(next); onOpenChange?.(next); };
  const utr = useRef<HTMLInputElement>(null);
  // Opened from the top of the page: bring the form into view, ready to type.
  useEffect(() => {
    if (!open) return;
    utr.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    utr.current?.focus({ preventScroll: true });
  }, [open]);
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState('');
  // Paid in pieces: the first payment's amount, and the payments after it. None = one payment of the full total.
  const [firstAmount, setFirstAmount] = useState('');
  const [more, setMore] = useState<PaymentRowInput[]>([]);
  const split = more.length > 0;
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The receipt is read as it is attached: boxes fill in for the salesman to check (never saved by itself).
  const slip = useSlipReader({
    files,
    expectedAmount: order.totalAmount,
    onRead: (f) => {
      if (f.reference) setReference((now) => now.trim() || f.reference);
      if (f.date && f.date <= today()) setPaidOn(f.date);
    },
  });
  // Carried-over receipt: attach it when it arrives, unless it breaks this form's rules.
  useEffect(() => {
    if (!initialFiles?.length) return;
    const tooBig = initialFiles.find((f) => f.size > MAX_ATTACHMENT_BYTES);
    const wrong = initialFiles.find((f) => !acceptsFile(f, PHOTO_OR_PDF));
    if (tooBig) setError(`"${tooBig.name}" is too large (${mb(MAX_ATTACHMENT_BYTES)} maximum).`);
    else if (wrong) setError(`"${wrong.name}" can't be attached here — only a photo (JPG, PNG, WebP) or a PDF.`);
    const ok = initialFiles.filter((f) => f.size <= MAX_ATTACHMENT_BYTES && acceptsFile(f, PHOTO_OR_PDF));
    if (ok.length) setFiles((now) => [...now.filter((f) => !ok.includes(f)), ...ok].slice(0, MAX_TRANSFER_FILES));
  }, [initialFiles]);

  if (!openForm) {
    if (!showButton) return null;
    return (
      <button type="button" onClick={() => setOpenForm(true)}
        className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-800 hover:bg-gray-50">
        <Landmark className="h-4 w-4 text-emerald-700" /> Customer already paid (bank transfer / GPay / UPI)
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!files.length) { setError('Add the payment screenshot or receipt from the customer.'); return; }
    const rows: PaymentRowInput[] = split ? [{ reference, amount: firstAmount, paidOn }, ...more] : [];
    const problem = split ? rowsProblem(rows, order.totalAmount) : null;
    if (problem) { setError(problem); return; }
    const what = split
      ? `${rows.length} payments adding up to ${rupees(order.totalAmount)} (${rows.map((r) => `${rupees(Number(r.amount))} UTR ${r.reference.trim()}`).join(' + ')})`
      : `a payment of ${rupees(order.totalAmount)}`;
    if (!window.confirm(`Record ${what}? The payment links for ${order.orderNumber} will be cancelled, and accounts will check the bank.`)) return;
    const form = new FormData();
    form.append('amount', String(order.totalAmount));
    form.append('reference', reference.trim());
    form.append('paidOn', paidOn);
    if (split) form.append('payments', JSON.stringify(toPayload(rows)));
    if (note.trim()) form.append('note', note.trim());
    if (slip.token) form.append('slipRead', slip.token);
    for (const f of files) form.append('proof', f);
    setBusy(true);
    try {
      await postForm(`/staff/sales/orders/${encodeURIComponent(order.id)}/bank-transfer`, form);
      setOpenForm(false);
      onDone();
    } catch (err) {
      setError(errorMessage(err, 'Could not record the bank transfer. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100';

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/40 p-5" aria-label="Record a bank transfer">
      <div>
        <h2 className="text-sm font-semibold text-gray-900">Customer already paid — {rupees(order.totalAmount)}</h2>
        <p className="mt-1 text-sm text-gray-600">
          The order stays unpaid until accounts finds the money in the bank and confirms it. Recording this cancels the payment links, so the customer cannot pay twice.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-gray-800">UTR / bank or UPI reference<SlipFieldTag source={slip.tag('reference', reference)} /></span>
          <input ref={utr} value={reference} onChange={(e) => setReference(e.target.value)} required maxLength={40}
            placeholder="From the customer's receipt" autoComplete="off" className={input} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-gray-800">Date paid<SlipFieldTag source={slip.tag('date', paidOn)} /></span>
          <DateField value={paidOn} max={today()} onChange={(v) => setPaidOn(v)} required className={input} />
        </label>
        {split && (
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Amount of this payment (₹)</span>
            <input value={firstAmount} onChange={(e) => setFirstAmount(e.target.value)} required inputMode="decimal"
              aria-label="Payment 1 amount" className={input} />
          </label>
        )}
      </div>

      {split ? (
        <div className="space-y-2">
          <PaymentRowsEditor rows={more} onChange={setMore} max={MAX_PAYMENT_ROWS - 1} first={2} today={today()} />
          <p className="text-sm text-gray-700" aria-live="polite">
            {rowsProblem([{ amount: firstAmount }, ...more], order.totalAmount) ?? `All ${more.length + 1} payments add up to ${rupees(order.totalAmount)}.`}
          </p>
        </div>
      ) : (
        <button type="button" onClick={() => setMore([{ reference: '', amount: '', paidOn: today() }])}
          className="text-sm font-medium text-emerald-800 hover:underline">
          Paid in parts? Add another payment
        </button>
      )}

      <label className="block text-sm">
        <span className="mb-1 block font-medium text-gray-800">Note for accounts <span className="font-normal text-gray-500">(optional)</span></span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2}
          placeholder="For example: paid from his company account" className={input} />
      </label>

      <div className="text-sm">
        <p className="mb-1 font-medium text-gray-800">Payment receipt — screenshot or PDF</p>
        <FilePicker files={files} onChange={setFiles} max={MAX_TRANSFER_FILES} accept={PHOTO_OR_PDF}
          label="Attach receipt (PDF or photo)" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
        <SlipReadStatus slip={slip} />
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Landmark className="h-4 w-4" />}
          Send to accounts
        </button>
        <button type="button" disabled={busy} onClick={() => { setOpenForm(false); setError(''); }}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
          Cancel
        </button>
      </div>
    </form>
  );
}
