'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Paperclip } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import FilePicker from '@/components/payments/FilePicker';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { extraMessage } from '@/components/payments/actionMessages';
import { postForm } from '@/components/payments/api';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { RECEIVED_PURPOSE_OPTIONS, extraKeys, extraUrl, newClientKey, type ExtraCharge, type OrderLine, type ReceivedPurpose } from './api';
import { DateField } from '@/components/ui/DateField';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
/** Today in India, as the date input wants it. */
const todayIst = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * Money the customer ALREADY paid outside the website (UPI / bank). Admin, the
 * Marketing head and Accounts (the server decides; this form only shows when it said so).
 * No approval: it counts as soon as it is saved, so the screenshot and the reason
 * are required. The server works out the new total — nothing is added up here.
 *
 * With `editing`, the same form changes that entry: it sends the entry's `rev`, so if
 * someone else changed it first the server refuses and nothing is overwritten.
 * A price change names the product line (picked for the user when there is only one).
 */
export default function RecordReceivedForm({ orderId, items = [], editing, onClose }: {
  orderId: string; items?: OrderLine[]; editing?: ExtraCharge; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const was = editing?.received;
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '');
  const [purpose, setPurpose] = useState<ReceivedPurpose | ''>(was?.purpose ?? '');
  const [lineId, setLineId] = useState(was?.item?.lineId ?? (items.length === 1 ? items[0].lineId : ''));
  const [reason, setReason] = useState(editing?.reason ?? '');
  const [receivedOn, setReceivedOn] = useState(() => (was?.on ? new Date(new Date(was.on).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10) : todayIst()));
  const [reference, setReference] = useState(was?.reference ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  // One key per form opened: pressing Save twice records one entry.
  const [clientKey] = useState(newClientKey);
  // An entry holds at most 3 screenshots in all (the server checks too).
  const roomForProof = editing ? Math.max(0, MAX_ATTACHMENTS - (was?.proof.length ?? 0)) : MAX_ATTACHMENTS;

  const save = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append('amount', amount);
      form.append('purpose', purpose);
      if (purpose === 'product' && lineId) form.append('item', lineId);
      form.append('reason', reason.trim());
      form.append('receivedOn', receivedOn);
      files.forEach((f) => form.append('proof', f));
      if (editing) {
        // An emptied reference clears it on an edit; a new entry simply leaves it out.
        form.append('reference', reference.trim());
        form.append('rev', String(editing.rev ?? 0));
        return postForm<{ extra?: ExtraCharge }>(extraUrl(editing.id, 'received'), form);
      }
      if (reference.trim()) form.append('reference', reference.trim());
      form.append('clientKey', clientKey);
      return postForm<{ extra?: ExtraCharge }>(`/staff/orders/${encodeURIComponent(orderId)}/extra-received`, form);
    },
    onSuccess: (res) => {
      const saved = res?.extra ?? editing;
      if (saved) showActionMessage(extraMessage(editing ? 'received-edit' : 'received', saved));
      queryClient.invalidateQueries({ queryKey: extraKeys.all });
      queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
      onClose();
    },
    onError: (e) => setError(errorMessage(e, editing ? 'Could not save the change. If someone else just changed it, close and open it again.' : 'Could not save this payment.')),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!purpose) { setError('Choose what this payment was for.'); return; }
    if (purpose === 'product' && items.length > 1 && !lineId) { setError('Choose which product\'s price changed.'); return; }
    if (!editing && !files.length) { setError('Attach the screenshot of the customer\'s payment.'); return; }
    if (reason.trim().length < 5) { setError('Write the reason for this payment.'); return; }
    save.mutate();
  };

  return (
    <form className="space-y-3 rounded-lg border border-green-200 bg-green-50/50 p-3" onSubmit={submit} aria-label={editing ? 'Edit money received' : 'Record money already received'}>
      <p className="text-xs text-gray-700">
        {editing
          ? <>Change this entry. Totals, GST, margin and Roav Points are worked out again. The change is kept in the entry&apos;s history.</>
          : <>For money the customer has <strong>already paid</strong> outside the website. It counts at once — no approval. Admin, Marketing head or Accounts can edit or void it.</>}
      </p>
      <fieldset>
        <legend className="mb-1 block text-xs font-medium text-gray-700">What was this payment for?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {RECEIVED_PURPOSE_OPTIONS.map((o) => (
            <label key={o.value} className={`flex cursor-pointer items-start gap-2 rounded-lg border bg-white p-2 text-sm ${purpose === o.value ? 'border-green-600 ring-2 ring-green-100' : 'border-gray-300'}`}>
              <input type="radio" name="received-purpose" className="mt-1" value={o.value} checked={purpose === o.value} onChange={() => setPurpose(o.value)} />
              <span><span className="font-medium text-gray-900">{o.label}</span><span className="block text-xs text-gray-500">{o.hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {purpose === 'product' && items.length > 1 && (
        <div>
          <label htmlFor="received-item" className="mb-1 block text-xs font-medium text-gray-700">Which product&apos;s price changed?</label>
          <select id="received-item" className={input} required value={lineId} onChange={(e) => setLineId(e.target.value)}>
            <option value="">Choose the product</option>
            {items.map((it) => <option key={it.lineId} value={it.lineId}>{it.name || 'Product'}{it.quantity > 1 ? ` × ${it.quantity}` : ''} — ₹{it.price.toLocaleString('en-IN')} each</option>)}
          </select>
        </div>
      )}
      {purpose === 'product' && items.length === 1 && (
        <p className="text-xs text-gray-600">Product: <strong>{items[0].name || 'Product'}</strong> — it will show at the new price.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="received-amount" className="mb-1 block text-xs font-medium text-gray-700">Amount received (₹){purpose === 'product' ? ', including GST' : ''}</label>
          <input id="received-amount" className={input} type="number" min={1} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label htmlFor="received-on" className="mb-1 block text-xs font-medium text-gray-700">Date the customer paid</label>
          <DateField id="received-on" className={input} required max={todayIst()} value={receivedOn} onChange={(v) => setReceivedOn(v)} />
        </div>
      </div>
      <div>
        <label htmlFor="received-reason" className="mb-1 block text-xs font-medium text-gray-700">Reason (the customer sees this on their order)</label>
        <textarea id="received-reason" className={input} rows={2} required minLength={5} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Example: Paid for the hardwire kit by UPI" />
      </div>
      <div>
        <label htmlFor="received-reference" className="mb-1 block text-xs font-medium text-gray-700">UTR / UPI reference (optional)</label>
        <input id="received-reference" className={input} maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>
      {roomForProof > 0 && <FilePicker files={files} onChange={setFiles} max={roomForProof} accept={PHOTO_OR_PDF} label={editing ? 'Add another screenshot (optional)' : 'Attach payment screenshot (photo or PDF)'} icon={<Paperclip className="h-4 w-4" />} onError={setError} />}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {save.isPending ? 'Saving…' : editing ? 'Save changes' : 'Save payment'}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold">Close</button>
      </div>
    </form>
  );
}
