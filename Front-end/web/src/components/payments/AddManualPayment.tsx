'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Paperclip } from 'lucide-react';
import { errorMessage, getExpenseOptions, paymentKeys, postForm, toLocalInput, fromLocalInput, type OrderMatch, type PaymentRequest } from './api';
import CourierPicker, { type PickedCourier } from './CourierPicker';
import FilePicker from './FilePicker';
import OrderPicker from './OrderPicker';
import SupplierPicker from './SupplierPicker';
import type { Supplier } from './suppliers';
import { useSlipReader } from './slipReader';
import SlipReadStatus, { SlipFieldTag } from './SlipReadStatus';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { DateTimeField } from '@/components/ui/DateField';
import { STAFF_TEAM_OPTIONS } from '@/lib/staffTeams';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';

/** Money paid outside the panel — never Razorpay (it records its own payments). */
export const MANUAL_METHODS = [
  { value: 'bank', label: 'Bank transfer' }, { value: 'upi', label: 'UPI' }, { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' },
] as const;
/** Courier payments belong to these teams only (the server checks it again). */
const COURIER_TEAMS = new Set(['procurement', 'operations']);
const NEEDS_REFERENCE = new Set(['bank', 'upi', 'cheque']);

/**
 * Accounts / admin, on the Paid list: record a payment that already went out of the
 * company outside the panel. The server checks every figure, refuses a UTR already
 * used (or a Razorpay one) and saves it as a normal paid record tagged "Manually added".
 * This form only collects what was typed; nothing here decides money.
 */
export default function AddManualPayment({ onDone, onCancel }: { onDone: (r: PaymentRequest) => void; onCancel: () => void }) {
  const [team, setTeam] = useState('operations');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('bank');
  const [reference, setReference] = useState('');
  const [at, setAt] = useState(toLocalInput());
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [toCourier, setToCourier] = useState(false);
  const [courier, setCourier] = useState<PickedCourier | null>(null);
  const [payeeName, setPayeeName] = useState('');
  const [order, setOrder] = useState<OrderMatch | null>(null);
  const [related, setRelated] = useState('');
  const [paidFrom, setPaidFrom] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One id per opened form: a double-pressed Save makes one record (the server checks it).
  const [clientId] = useState(() => `mp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

  const options = useQuery({ queryKey: paymentKeys.options(team), queryFn: () => getExpenseOptions(team) });
  const categories = options.data?.options.categories ?? [];
  const courierTeam = COURIER_TEAMS.has(team);
  const forCourier = courierTeam && toCourier;
  const typed = Number(amount);
  const slip = useSlipReader({
    files,
    expectedAmount: Number.isFinite(typed) && typed > 0 ? typed : undefined,
    onRead: (f) => {
      if (f.reference && !reference) setReference(f.reference);
      if (f.transactionAt && new Date(f.transactionAt).getTime() <= Date.now()) setAt(toLocalInput(f.transactionAt));
    },
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (forCourier && !courier) { setError('Choose the courier partner from the list.'); return; }
    const form = new FormData();
    form.append('clientId', clientId);
    form.append('team', team);
    if (!forCourier) form.append('category', category);
    form.append('amount', amount.trim());
    form.append('method', method);
    form.append('reference', reference.trim());
    form.append('transactionAt', fromLocalInput(at));
    if (forCourier && courier) form.append('courierPartnerId', courier.id);
    else if (supplier) form.append('supplierId', supplier.id);
    else form.append('payee', JSON.stringify({ name: payeeName.trim() }));
    if (order) form.append('orderId', order.id);
    if (related.trim()) form.append('relatedPayment', related.trim());
    form.append('paidFrom', paidFrom.trim());
    form.append('paidBy', paidBy.trim());
    form.append('description', note.trim());
    if (slip.token) form.append('slipRead', slip.token);
    for (const f of files) form.append('proof', f);
    setBusy(true);
    try {
      const res = await postForm<{ request: PaymentRequest }>('/payment-requests/manual', form);
      onDone(res.request);
    } catch (err) {
      setError(errorMessage(err, 'Could not add the payment. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} aria-label="Add a payment made outside the panel" className="space-y-3 rounded-lg border border-blue-200 bg-white p-4">
      <div>
        <h3 className="text-sm font-semibold text-gray-900">Add a payment already made</h3>
        <p className="text-xs text-gray-600">
          For money that already went out outside the panel — a bank transfer or UPI from the company account, a cheque, cash or a card.
          Not for Razorpay payments (those record themselves). It is saved as paid and marked “Manually added” with your name.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label} htmlFor="mp-amount">Amount (₹)</label>
          <input id="mp-amount" className={input} required inputMode="decimal" pattern="\d+(\.\d{1,2})?" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="12500" /></div>
        <div><label className={label} htmlFor="mp-at">Paid on (date &amp; time)<SlipFieldTag source={slip.tag('transactionAt', at)} /></label>
          <DateTimeField id="mp-at" className={input} max={toLocalInput()} value={at} onChange={(v) => setAt(v)} /></div>
        <div><label className={label} htmlFor="mp-method">How it was paid</label>
          <select id="mp-method" className={input} value={method} onChange={(e) => setMethod(e.target.value)}>
            {MANUAL_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select></div>
        <div><label className={label} htmlFor="mp-ref">{method === 'cheque' ? 'Cheque number' : 'UTR / transaction ID'}<SlipFieldTag source={slip.tag('reference', reference)} /></label>
          <input id="mp-ref" className={input} maxLength={120} required={NEEDS_REFERENCE.has(method)} value={reference} onChange={(e) => setReference(e.target.value)}
            placeholder={NEEDS_REFERENCE.has(method) ? '' : 'Optional'} /></div>
        <div><label className={label} htmlFor="mp-team">For team</label>
          <select id="mp-team" className={input} value={team} onChange={(e) => { setTeam(e.target.value); setCategory(''); }}>
            {STAFF_TEAM_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select></div>
        {!forCourier && (
          <div><label className={label} htmlFor="mp-category">What it was for</label>
            <select id="mp-category" className={input} required value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Choose…</option>
              {categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select></div>
        )}
      </div>
      <fieldset>
        <legend className={label}>Paid to</legend>
        {courierTeam && (
          <div className="mb-2 flex flex-wrap gap-4 text-sm text-gray-900">
            <label className="flex items-center gap-2">
              <input type="radio" name="mp-paid-to" checked={!toCourier} onChange={() => setToCourier(false)} /> Supplier or someone else
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="mp-paid-to" checked={toCourier} onChange={() => setToCourier(true)} /> Courier partner
            </label>
          </div>
        )}
        {forCourier ? (
          <>
            <label className="sr-only" htmlFor="mp-courier">Courier partner</label>
            <CourierPicker id="mp-courier" picked={courier} onPick={setCourier} />
            <p className="mt-1 text-xs text-gray-600">It is added to what this courier partner has been paid.</p>
          </>
        ) : (
          <>
            <SupplierPicker picked={supplier} onPick={setSupplier} />
            {!supplier && (
              <input aria-label="Paid to (name)" className={`${input} mt-2`} maxLength={120} required value={payeeName} onChange={(e) => setPayeeName(e.target.value)}
                placeholder="Or type who was paid (a shop, a person)" />
            )}
          </>
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label} htmlFor="mp-from">Paid from (company account / card)</label>
          <input id="mp-from" className={input} maxLength={80} value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)} placeholder="HDFC current account" /></div>
        <div><label className={label} htmlFor="mp-by">Sent by</label>
          <input id="mp-by" className={input} maxLength={80} value={paidBy} onChange={(e) => setPaidBy(e.target.value)} placeholder="Who made the payment" /></div>
        <div className="sm:col-span-2"><label className={label} htmlFor="mp-order">Related order (optional)</label>
          <OrderPicker id="mp-order" picked={order} onPick={setOrder} /></div>
        <div><label className={label} htmlFor="mp-related">Related payment (optional)</label>
          <input id="mp-related" className={input} maxLength={20} value={related} onChange={(e) => setRelated(e.target.value)} placeholder="PR-0412" /></div>
      </div>
      <div className="text-sm">
        <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF}
          label="Attach payment screenshot" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
        <SlipReadStatus slip={slip} expectedAmount={Number.isFinite(typed) && typed > 0 ? typed : undefined} />
      </div>
      <textarea aria-label="Note" className={input} rows={2} maxLength={2000} required={files.length === 0} value={note} onChange={(e) => setNote(e.target.value)}
        placeholder={files.length ? 'Note (optional)' : 'No screenshot? Say why (for example: paid in cash) and what it was for'} />
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save payment
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
    </form>
  );
}
