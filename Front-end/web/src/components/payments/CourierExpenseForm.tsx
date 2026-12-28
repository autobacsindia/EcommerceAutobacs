'use client';

import { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Camera, Loader2, Paperclip } from 'lucide-react';
import { DateField } from '@/components/ui/DateField';
import { newClientId } from '@/components/tasks/types';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { richTextToPlain } from '@/lib/richText';
import { errorMessage, toLocalInput, type OrderMatch, type PaymentRequest } from './api';
import CourierPicker, { type PickedCourier } from './CourierPicker';
import { courierKeys, listCourierPartners, saveCourierExpense } from './couriers';
import FilePicker from './FilePicker';
import OrderPicker from './OrderPicker';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';
const choice = (on: boolean) => `flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${on ? 'border-blue-600 bg-blue-50' : 'border-gray-300 bg-white hover:bg-gray-50'}`;

const METHODS = [
  { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }, { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' }, { value: 'cheque', label: 'Cheque' }, { value: 'other', label: 'Other' },
] as const;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The courier on a parcel ("DTDC") and a saved partner ("DTDC Express") look like the same one: every word of one is in the other. */
export const sameCourier = (a: string, b: string) => {
  const [x, y] = [norm(a).split(' ').filter(Boolean), norm(b).split(' ').filter(Boolean)];
  const [less, more] = x.length <= y.length ? [x, y] : [y, x];
  return less.length > 0 && less.every((w) => more.includes(w));
};

/** The order's own courier, when it is one of our active partners. */
function useOrderCourier(courier: string) {
  // The first word finds "DTDC" for "DTDC Express", and the other way round.
  const params = { q: norm(courier).split(' ')[0], sort: 'name' };
  const q = useQuery({
    queryKey: [...courierKeys.list(params), 'suggest'],
    queryFn: () => listCourierPartners(params),
    enabled: params.q.length >= 2,
    staleTime: 60 * 1000,
  });
  const same = (q.data?.partners ?? []).filter((p) => p.active && sameCourier(p.name, courier));
  return same.find((p) => norm(p.name) === norm(courier)) ?? same[0] ?? null;
}

/**
 * Record a courier expense with whatever is known (owner, 2026-12-28): nothing is required.
 * Without a courier partner or an amount the server keeps it as "Details missing" until
 * someone fills it in. "Already paid" goes to accounts to check and is never paid again;
 * "Not paid yet" is the usual accounts → admin payment. With `existing`, the same form
 * fills in or corrects one. The server checks everything again.
 */
export default function CourierExpenseForm({ order, orderCourier = '', existing, onDone, onCancel }: {
  /** Opened from an order (Deliveries): linked to it. */
  order?: { id: string; number: string };
  /** The courier on that order's parcel, to suggest it. */
  orderCourier?: string;
  existing?: PaymentRequest;
  onDone: (r: PaymentRequest) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const was = existing?.paidAlready ?? null;
  const incomplete = existing?.status === 'incomplete';
  const wasRemarks = existing ? richTextToPlain(existing.description || '') : '';
  const wasDay = was?.on ? toLocalInput(was.on).slice(0, 10) : '';
  const [partner, setPartner] = useState<PickedCourier | null>(existing?.courierPartner ? { id: existing.courierPartner.id, name: existing.payee.name } : null);
  const [amount, setAmount] = useState(existing?.amount ? String(existing.amount) : '');
  const [linked, setLinked] = useState<OrderMatch | null>(existing?.order ? { ...existing.order, customer: '', total: null, createdAt: '' } as unknown as OrderMatch : null);
  const [paid, setPaid] = useState(existing ? Boolean(was) : true);
  const [paidOn, setPaidOn] = useState(wasDay);
  const [method, setMethod] = useState(was?.method ?? '');
  const [reference, setReference] = useState(was?.reference ?? '');
  const [remarks, setRemarks] = useState(wasRemarks);
  const [reason, setReason] = useState('');
  const [bills, setBills] = useState<File[]>([]);
  const [proofs, setProofs] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One key per form: a double click, or a retry after a dropped reply, saves one record.
  const key = useRef(newClientId());
  const suggested = useOrderCourier(orderCourier);

  const n = Number(amount);
  const missing = [!partner && 'courier partner', !(n > 0) && 'amount'].filter(Boolean).join(' and ');
  const needsReason = Boolean(existing) && !incomplete;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (amount.trim() && (!Number.isFinite(n) || n <= 0)) { setError('Enter the amount in rupees, or leave it empty.'); return; }
    if (amount.trim() && Math.round(n * 100) / 100 !== n) { setError('Rupees with at most two decimals (paise).'); return; }
    const paidGiven = paid && Boolean(paidOn || method || reference.trim() || proofs.length);
    if (!partner && !amount.trim() && !linked && !order && !paidGiven && !remarks.trim() && !bills.length) {
      setError('Fill at least one thing — the courier partner, the amount, or a remark.'); return;
    }
    if (needsReason && reason.trim().length < 3) { setError('Say why you are changing it — accounts sees this.'); return; }
    const form = new FormData();
    form.append('courierPartnerId', partner?.id ?? '');
    form.append('amount', amount.trim() ? String(n) : '');
    form.append('orderId', order?.id ?? linked?.id ?? '');
    form.append('paid', String(paid));
    form.append('paidOn', paid ? paidOn : '');
    form.append('method', paid ? method : '');
    form.append('reference', paid ? reference.trim() : '');
    if (!existing || remarks.trim() !== wasRemarks.trim()) form.append('description', remarks.trim());
    for (const f of bills) form.append('bill', f);
    if (paid) for (const f of proofs) form.append('proof', f);
    if (existing) {
      form.append('rev', String(existing.rev ?? 0));
      form.append('formKey', key.current);
      if (needsReason) form.append('reason', reason.trim());
    } else form.append('clientId', key.current);
    setBusy(true);
    try {
      onDone(await saveCourierExpense(form, existing?.id));
    } catch (err) {
      setError(errorMessage(err, 'Could not save it. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label="Courier expense" className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
      <div>
        <h3 className="text-base font-semibold text-gray-900">
          {existing ? (incomplete ? `Fill in ${existing.number}` : `Edit ${existing.number}`) : order ? `Courier expense for order ${order.number}` : 'New courier expense'}
        </h3>
        <p className="text-sm text-gray-600">Fill what you know. Nothing here is a must.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={label} htmlFor={`${ids}-courier`}>Courier partner</label>
          <CourierPicker id={`${ids}-courier`} picked={partner} onPick={setPartner} />
          {!partner && suggested && (
            <button type="button" onClick={() => setPartner(suggested)} className="mt-1 text-left text-sm font-medium text-blue-700 hover:underline">
              Use {suggested.name} — this order&apos;s courier
            </button>
          )}
        </div>
        <div>
          <label className={label} htmlFor={`${ids}-amt`}>Amount (₹)</label>
          <input id={`${ids}-amt`} className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="850" />
        </div>
      </div>

      {!order && (
        <div>
          <label className={label} htmlFor={`${ids}-order`}>Order</label>
          <OrderPicker id={`${ids}-order`} picked={linked} onPick={setLinked} />
          {!linked && <p className="mt-1 text-xs text-gray-500">Cannot find the order? Write its number in Remarks.</p>}
        </div>
      )}

      {/* An accounts-stage record stays "already paid": owed money is a new record (the server says the same). */}
      {!needsReason && (
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className={label}>Is it paid?</legend>
          <label className={choice(paid)}>
            <input type="radio" name={`${ids}-paid`} className="mt-1" checked={paid} onChange={() => setPaid(true)} />
            <span><span className="font-semibold text-gray-900">Already paid</span><span className="block text-xs text-gray-600">Accounts checks it. Nobody pays it again.</span></span>
          </label>
          <label className={choice(!paid)}>
            <input type="radio" name={`${ids}-paid`} className="mt-1" checked={!paid} onChange={() => setPaid(false)} />
            <span><span className="font-semibold text-gray-900">Not paid yet</span><span className="block text-xs text-gray-600">Accounts approves, then the admin pays the courier.</span></span>
          </label>
        </fieldset>
      )}

      {paid && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={label} htmlFor={`${ids}-on`}>Payment date</label>
            <DateField id={`${ids}-on`} className={input} value={paidOn} onChange={setPaidOn} max={toLocalInput(new Date().toISOString()).slice(0, 10)} />
          </div>
          <div>
            <label className={label} htmlFor={`${ids}-how`}>Payment method</label>
            <select id={`${ids}-how`} className={input} value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">Not known</option>
              {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor={`${ids}-ref`}>Transaction reference</label>
            <input id={`${ids}-ref`} className={input} maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / UPI reference" />
          </div>
        </div>
      )}

      <div>
        <label className={label} htmlFor={`${ids}-what`}>Description or remarks</label>
        <textarea id={`${ids}-what`} className={input} rows={2} maxLength={2000} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Two parcels to Kochi, docket D-2231" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <FilePicker files={bills} onChange={setBills} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF} label="Attach the courier's bill" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
        {paid && <FilePicker files={proofs} onChange={setProofs} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF} label="Attach the payment screenshot" icon={<Camera className="h-4 w-4" />} onError={setError} />}
      </div>

      {needsReason && (
        <div>
          <label className={label} htmlFor={`${ids}-why`}>Why are you changing it?</label>
          <input id={`${ids}-why`} className={input} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}

      {missing && !needsReason && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Without the {missing} it is saved as <strong>Details missing</strong>. It is not sent to accounts or added to any total until that is filled in.
        </p>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {missing && !needsReason ? 'Save for now' : existing && !incomplete ? 'Save changes' : 'Save and send to accounts'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
    </form>
  );
}

/** What happened, in words, after saving. */
export const courierSavedText = (r: PaymentRequest) => (r.status === 'incomplete'
  ? `Saved ${r.number}. Still missing: ${(r.missing ?? []).join(', ').toLowerCase()}. You will find it under Details missing.`
  : r.paidAlready
    ? `Saved ${r.number}. Accounts will check it; it is marked as already paid.`
    : `Saved ${r.number}. Accounts approves it, then the admin pays.`);
