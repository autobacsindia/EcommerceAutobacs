'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2, Truck } from 'lucide-react';
import { errorMessage, moveToCourier, rupees, type PaymentRequest } from './api';
import CourierPicker from './CourierPicker';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { movedToCourierMessage } from './actionMessages';
import { courierPayLine, type CourierPartner } from './couriers';

/**
 * "Move to courier partner" on an ordinary expense that is really a courier charge, so it
 * can be paid together with that partner's other payments. The amount and approval stay;
 * the server replaces who is paid with the partner's saved details (shown before saving).
 */
export default function MoveToCourier({ r, onSaved }: { r: PaymentRequest; onSaved: (next: PaymentRequest) => void }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<CourierPartner | null>(null);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: async () => (await moveToCourier(r.id, picked?.id ?? '', r.rev)).request,
    onSuccess: (next) => { setOpen(false); setError(''); showActionMessage(movedToCourierMessage(next, picked?.name ?? '')); onSaved(next); },
    onError: (e) => setError(errorMessage(e, 'Could not move it. Refresh and try again.')),
  });
  if (!r.can.moveToCourier) return null;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
        <Truck className="h-4 w-4" /> Move to courier partner
      </button>
    );
  }
  // A QR partner whose picture is not uploaded yet cannot be paid by it.
  const payLine = picked && (picked.payment.method !== 'qr' || picked.payment.hasQr) ? courierPayLine(picked) : '';
  return (
    <div className="space-y-2 rounded-xl border border-gray-200 p-3 text-sm">
      <p className="font-semibold text-gray-900">Move to courier partner</p>
      <p className="text-gray-600">Then it can be paid together with their other payments. The amount ({rupees(r.amount)}) and approval stay the same.</p>
      <label htmlFor="move-courier" className="sr-only">Courier partner</label>
      <CourierPicker id="move-courier" placeholder="Choose the courier partner" picked={picked} disabled={save.isPending} onPick={(p) => { setPicked(p as CourierPartner | null); setError(''); }} />
      {picked && (
        <p className="rounded-lg bg-amber-50 p-2 text-amber-900">
          {payLine ? <>It will be paid to their saved details: <strong>{payLine}</strong>. These replace the details and QR on this payment.</> : 'No pay details are saved for them yet. Add them in Courier partners first.'}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={!payLine || save.isPending} onClick={() => save.mutate()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Move
        </button>
        <button type="button" disabled={save.isPending} onClick={() => { setOpen(false); setPicked(null); setError(''); }} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-red-700">{error}</p>}
    </div>
  );
}
