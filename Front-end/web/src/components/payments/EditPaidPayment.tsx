'use client';

import { useState } from 'react';
import { Loader2, Paperclip } from 'lucide-react';
import { accountName, billAmount, errorMessage, fileHref, postForm, rupees, type PaymentRequest, toLocalInput, fromLocalInput } from './api';
import FilePicker from './FilePicker';
import { useSlipReader } from './slipReader';
import SlipReadStatus, { SlipFieldTag } from './SlipReadStatus';
import { MAX_ATTACHMENTS, MAX_ATTACHMENTS_PER_RECORD, PHOTO_OR_PDF } from '@/lib/attachments';
import { DateTimeField } from '@/components/ui/DateField';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';

/**
 * Admin or accounts: correct a PAID payment's record — how it was paid, the reference / UTR,
 * the payment screenshots, a note. The amount and who was paid are not here on
 * purpose: the money has left. The one exception is a foreign bill's rupees —
 * the admin's own record of the bank debit, so a typo in it can be fixed (logged).
 * A payment made in one transfer with others is corrected together with them
 * (the server does that).
 */
export default function EditPaidPayment({ r, onDone, onCancel }: { r: PaymentRequest; onDone: (r: PaymentRequest) => void; onCancel: () => void }) {
  const [method, setMethod] = useState(r.payment?.method || 'bank');
  const [reference, setReference] = useState(r.payment?.reference || '');
  const [at, setAt] = useState(toLocalInput(r.payment?.transactionAt || r.payment?.paidAt || new Date()));
  const [note, setNote] = useState('');
  // Paid from a foreign account: no rupees exist to correct — its account name may be.
  const abroad = r.paidFrom || null;
  const foreign = Boolean(billAmount(r)) && !abroad;
  const [debit, setDebit] = useState(foreign ? String(r.amount) : '');
  const [account, setAccount] = useState(abroad?.label || '');
  const [remove, setRemove] = useState<string[]>([]);
  const [add, setAdd] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One id per opened form: a double-pressed Save lands once (the server checks it).
  const [formKey] = useState(() => `ep-${r.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  // A newly added screenshot is read: correcting the record is why it was added, so its
  // values replace the old ones in the boxes — still only saved when the admin presses Save.
  const slip = useSlipReader({
    files: add,
    excludeId: r.id,
    onRead: (f) => {
      if (f.reference) setReference(f.reference);
      if (f.transactionAt && new Date(f.transactionAt).getTime() <= Date.now()) setAt(toLocalInput(f.transactionAt));
    },
  });
  const proofs = r.files.filter((f) => f.kind === 'proof');
  // The server's per-save and per-record limits, counting the ones ticked for removal as gone.
  const room = Math.max(0, Math.min(MAX_ATTACHMENTS, MAX_ATTACHMENTS_PER_RECORD - (r.files.length - remove.length)));

  // What the boxes started with: a Save that changes none of it would be a silent no-op on
  // the server (it answers 200 and records nothing), which reads as "my edit didn't save".
  const [startAt] = useState(at);
  const changed = method !== (r.payment?.method || 'bank')
    || reference.trim() !== (r.payment?.reference || '')
    || at !== startAt
    || remove.length > 0 || add.length > 0
    || (foreign && debit.trim() !== '' && Number(debit) !== r.amount)
    || (Boolean(abroad) && account.trim() !== (abroad?.label || ''));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!changed) {
      setError('Nothing to save yet — paid by, reference / UTR, the date & time and the screenshots are the same as before. Change one of them, then press Save.');
      return;
    }
    const form = new FormData();
    form.append('method', method);
    form.append('reference', reference.trim());
    if (at) form.append('transactionAt', fromLocalInput(at));
    form.append('reason', note.trim());
    form.append('formKey', formKey);
    if (foreign && debit.trim() && Number(debit) !== r.amount) form.append('rupees', debit.trim());
    if (abroad && account.trim() !== abroad.label) form.append('accountLabel', account.trim());
    if (remove.length) form.append('removeFileIds', JSON.stringify(remove));
    if (slip.token) form.append('slipRead', slip.token);
    for (const f of add) form.append('proof', f);
    setBusy(true);
    try {
      const res = await postForm<{ request: PaymentRequest }>(`/payment-requests/${encodeURIComponent(r.id)}/payment`, form, 'PUT');
      onDone(res.request);
    } catch (err) {
      setError(errorMessage(err, 'Could not save the changes. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} aria-label="Edit payment record" className="space-y-3">
      <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-600">
        {foreign
          ? <>Correct how this was paid, or a typo in the rupees the bank debited for {billAmount(r)}. Who was paid can&apos;t change.</>
          : <>Correct how this was paid: paid by, reference / UTR, the date &amp; time and the screenshots. The details, the amount and who was paid stay as they are once it is paid — the money has already gone.</>}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label} htmlFor="ep-method">Paid by</label>
          <select id="ep-method" className={input} value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="bank">Bank transfer</option><option value="upi">UPI</option><option value="card">Card</option><option value="cheque">Cheque</option><option value="cash">Cash</option>
            {/* A payment added by hand was never paid through Razorpay (the server refuses it). */}
            {!r.manual && <option value="razorpay">Razorpay</option>}<option value="other">Other</option>
          </select></div>
        <div><label className={label} htmlFor="ep-ref">Reference / UTR<SlipFieldTag source={slip.tag('reference', reference)} /></label>
          <input id="ep-ref" className={input} maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" /></div>
        {foreign && (
          <div className="sm:col-span-2"><label className={label} htmlFor="ep-rupees">Rupees debited (₹) — was {rupees(r.amount)}</label>
            <input id="ep-rupees" className={input} required inputMode="decimal" pattern="\d+(\.\d{1,2})?" value={debit} onChange={(e) => setDebit(e.target.value)} /></div>
        )}
        {abroad && (
          <div className="sm:col-span-2"><label className={label} htmlFor="ep-account">Paid from — {billAmount(r)} sent, no rupees debited</label>
            <input id="ep-account" className={input} maxLength={80} value={account} onChange={(e) => setAccount(e.target.value)} placeholder={accountName(abroad)} /></div>
        )}
        <div className="sm:col-span-2"><label className={label} htmlFor="ep-at">Transaction date &amp; time<SlipFieldTag source={slip.tag('transactionAt', at)} /></label>
          <DateTimeField id="ep-at" className={input} max={toLocalInput()} value={at} onChange={(v) => setAt(v)} /></div>
      </div>
      {proofs.length > 0 && (
        <fieldset>
          <legend className={label}>Payment screenshots</legend>
          <ul className="space-y-1">
            {proofs.map((f) => (
              <li key={f.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" aria-label={`Remove ${f.name || 'screenshot'}`} checked={remove.includes(f.id)}
                  onChange={(e) => setRemove(e.target.checked ? [...remove, f.id] : remove.filter((x) => x !== f.id))} />
                <a href={fileHref(r.id, f.id)} target="_blank" rel="noopener noreferrer" className={`text-blue-700 hover:underline ${remove.includes(f.id) ? 'line-through opacity-60' : ''}`}>{f.name || 'Screenshot'}</a>
                {remove.includes(f.id) && <span className="text-xs text-red-700">will be removed</span>}
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div className="text-sm">
        {room > 0 || add.length ? (
          <>
            <FilePicker files={add} onChange={setAdd} max={Math.max(room, add.length)} accept={PHOTO_OR_PDF}
              label="Add payment screenshots" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
            <SlipReadStatus slip={slip} expectedAmount={billAmount(r) ? undefined : r.amount} />
          </>
        ) : (
          <p className="text-xs text-gray-600">This payment already has {MAX_ATTACHMENTS_PER_RECORD} files. Tick one to remove before adding another.</p>
        )}
      </div>
      <textarea aria-label="Why the change" className={input} rows={2} required minLength={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why the change (kept in the history; whoever raised it is told)" />
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save changes
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
    </form>
  );
}
