'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2, Truck, Undo2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { DateField } from '@/components/ui/DateField';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { formatDateIST } from '@/lib/datetime';
import { dayText, errorMessage, paymentMoney, type OrderPayment, type PaymentRequest, type SupplierPayLater } from './api';

/**
 * "Supplier ships now, we pay later": the supplier sends the goods before we pay, and the
 * payment stays owed. The same line on every list, so accounts, the admin and procurement
 * all see that the money is still to be sent — and, once the goods have left, that it is
 * due for something already shipped.
 */
export function PayLaterLine({ payLater, paid = false, className = '' }: { payLater?: SupplierPayLater | null; paid?: boolean; className?: string }) {
  if (!payLater || paid) return null;
  const by = [payLater.byName && `Agreed by ${payLater.byName}`, payLater.at && `on ${formatDateIST(payLater.at)}`].filter(Boolean).join(' ');
  return (
    <span role="note" aria-label="Supplier ships before payment" className={`flex items-start gap-1 text-xs text-amber-900 ${className}`}>
      <Truck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        <strong>{payLater.shipped ? 'Shipped, supplier not paid yet' : 'Supplier ships now, we pay later'}</strong>
        {payLater.payBy && <> · pay by {dayText(payLater.payBy)}</>}
        {payLater.note && <>: {payLater.note}</>}
        {by && <span className="block text-amber-900/80">{by}</span>}
      </span>
    </span>
  );
}

/**
 * The button on an approved supplier payment, for procurement and the admin (the server
 * decides: `canPayLater` / `canUndoPayLater`). Nothing is paid here: it only lets the
 * items go out while the payment stays in the admin's list.
 */
export default function PayLaterControl({ r, onDone }: { r: OrderPayment; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [payBy, setPayBy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const send = useMutation({
    mutationFn: async (undo: boolean) => (await apiClient.post<{ request: PaymentRequest }>(
      `/payment-requests/${r.id}/pay-later${undo ? '/undo' : ''}`, undo ? {} : { payBy, note: note.trim() })).request,
    onSuccess: (_next, undo) => {
      setAsking(false); setError('');
      showActionMessage(undo
        ? { id: `payment:${r.id}`, title: `${r.number}: the item waits for the payment again`, detail: `${r.payee} is paid first, as usual.`, next: 'the admin pays it, then the item can be dispatched.' }
        : { id: `payment:${r.id}`, title: `${r.payee} ships now, we pay later`, detail: `${r.number} (${paymentMoney(r)}) is still to be paid.`, next: 'add the supplier’s photo under “Ready to dispatch”.' });
      onDone();
    },
    onError: (e) => setError(errorMessage(e, 'That did not work. Refresh and try again.')),
  });
  const alert = error && <p role="alert" className="text-xs text-red-700">{error}</p>;

  if (r.payLaterNeedsApproval) {
    return <p className="text-xs text-gray-600">Supplier can ship before we pay? Accounts must approve {r.number} first. Then “Supplier ships now, we pay later” shows here.</p>;
  }
  if (r.canUndoPayLater) {
    return (
      <div className="space-y-1">
        <button type="button" disabled={send.isPending}
          onClick={() => { if (window.confirm(`Take back “we pay later” on ${r.number}? The item cannot be dispatched until the payment is made.`)) send.mutate(true); }}
          className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {send.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />} Undo “we pay later”
        </button>
        {alert}
      </div>
    );
  }
  if (!r.canPayLater) return null;
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-sm font-semibold text-blue-800 hover:bg-blue-50">
        <Truck className="h-4 w-4" /> Supplier ships now, we pay later
      </button>
    );
  }
  return (
    <form aria-label="Supplier ships now, we pay later" onSubmit={(e) => { e.preventDefault(); setError(''); send.mutate(false); }}
      className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
      <p className="text-sm text-gray-800">
        Only if <strong>{r.payee}</strong> agreed to send it before we pay. The item can then be dispatched, and <strong>{paymentMoney(r)}</strong> ({r.number}) stays to be paid.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-gray-700">Pay by (optional)
          <DateField aria-label="Pay by" value={payBy} onChange={setPayBy} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </label>
        <label className="block text-xs text-gray-700">Note (optional)
          <input aria-label="Note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. agreed on the phone"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={send.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Yes, ship now
        </button>
        <button type="button" onClick={() => { setAsking(false); setError(''); }} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Back</button>
      </div>
      {alert}
    </form>
  );
}
