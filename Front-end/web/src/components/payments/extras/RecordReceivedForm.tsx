'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Paperclip } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import FilePicker from '@/components/payments/FilePicker';
import { postForm } from '@/components/payments/api';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { extraKeys, newClientKey } from './api';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
/** Today in India, as the date input wants it. */
const todayIst = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * Money the customer ALREADY paid outside the website (UPI / bank). Admin and the
 * Marketing head only (the server decides; this form only shows when it said so).
 * No approval: it counts as soon as it is saved, so the screenshot and the reason
 * are required. The server works out the new total — nothing is added up here.
 */
export default function RecordReceivedForm({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [receivedOn, setReceivedOn] = useState(todayIst);
  const [reference, setReference] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  // One key per form opened: pressing Save twice records one entry.
  const [clientKey] = useState(newClientKey);

  const save = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append('amount', amount);
      form.append('reason', reason.trim());
      form.append('receivedOn', receivedOn);
      if (reference.trim()) form.append('reference', reference.trim());
      form.append('clientKey', clientKey);
      files.forEach((f) => form.append('proof', f));
      return postForm(`/staff/orders/${encodeURIComponent(orderId)}/extra-received`, form);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: extraKeys.all });
      queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
      onClose();
    },
    onError: (e) => setError(errorMessage(e, 'Could not save this payment.')),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!files.length) { setError('Attach the screenshot of the customer\'s payment.'); return; }
    if (reason.trim().length < 5) { setError('Write the reason for this payment.'); return; }
    save.mutate();
  };

  return (
    <form className="space-y-3 rounded-lg border border-green-200 bg-green-50/50 p-3" onSubmit={submit} aria-label="Record money already received">
      <p className="text-xs text-gray-700">For money the customer has <strong>already paid</strong> outside the website. It counts at once — no approval. Only the admin can undo it.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="received-amount" className="mb-1 block text-xs font-medium text-gray-700">Amount received, including GST (₹)</label>
          <input id="received-amount" className={input} type="number" min={1} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label htmlFor="received-on" className="mb-1 block text-xs font-medium text-gray-700">Date the customer paid</label>
          <input id="received-on" className={input} type="date" required max={todayIst()} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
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
      <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF} label="Attach payment screenshot (photo or PDF)" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {save.isPending ? 'Saving…' : 'Save payment'}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold">Close</button>
      </div>
    </form>
  );
}
