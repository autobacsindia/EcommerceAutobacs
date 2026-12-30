'use client';

import { useMutation } from '@tanstack/react-query';
import { Hand, Loader2, Send } from 'lucide-react';
import { useState } from 'react';
import apiClient from '@/lib/api-client';
import { formatDateTimeIST } from '@/lib/datetime';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { approvalBlocks, errorMessage, type Quotation } from './types';

/**
 * A Carkart request: a bulk buyer sent it from the Partner app. Nobody owns it until
 * a seller takes it. The buyer sees a version, and can accept it in the app, only
 * after the seller shares it here; an edit has to be shared again.
 */
export default function CarkartRequestPanel({ quote, onChanged }: { quote: Quotation; onChanged: () => void }) {
  const [error, setError] = useState('');
  const act = useMutation({
    mutationFn: (what: 'claim' | 'share') => apiClient.post(`/staff/sales/quotations/${encodeURIComponent(quote.id)}/${what}`, {}),
    onSuccess: (_res, what) => {
      const buyer = quote.partner?.companyName ?? 'the buyer';
      showActionMessage(what === 'claim'
        ? { id: `quotation:${quote.id}`, title: `Request ${quote.number} is now yours`, detail: `From ${buyer}. Other sellers can no longer take it.`, next: 'check the products, prices and delivery, then share it with the buyer.' }
        : { id: `quotation:${quote.id}`, title: `Quotation ${quote.number} shared with ${buyer}`, detail: 'They can see this version in their app.', next: 'the buyer accepts it in the app. If you change it, share it again.' });
      setError(''); onChanged();
    },
    // No reload here: once another seller has it this page is a 404, and the reason would be lost.
    onError: (e) => setError(errorMessage(e, 'That did not work. Try again.')),
  });
  const p = quote.partner;
  if (!p) return null;
  const live = quote.status === 'open';
  const waiting = live || quote.status === 'expired';
  const button = 'mt-3 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50';
  const Icon = act.isPending ? Loader2 : p.unclaimed ? Hand : Send;

  return (
    <section aria-label="Carkart request" className="rounded-xl border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900">
      <p className="font-semibold">Carkart request from {p.companyName}</p>
      <p>Sent from the Partner app on {formatDateTimeIST(p.requestedAt)}.</p>
      {p.note && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-white p-3 text-gray-800">“{p.note}”</p>}

      {waiting && p.unclaimed && (
        <>
          <p className="mt-2">Nobody has taken this yet. Take it to check the prices and answer the buyer.</p>
          <button type="button" className={button} disabled={act.isPending} onClick={() => act.mutate('claim')}>
            <Icon className={`h-4 w-4 ${act.isPending ? 'animate-spin' : ''}`} /> Take this request
          </button>
        </>
      )}
      {live && !p.unclaimed && p.shared && (
        <p className="mt-2">Shared{p.sharedAt ? ` on ${formatDateTimeIST(p.sharedAt)}` : ''}. The buyer can accept it in their app.</p>
      )}
      {live && !p.unclaimed && !p.shared && (approvalBlocks(quote.approval)
        ? <p className="mt-2">Get the discount approved, then share it with the buyer.</p>
        : (
          <>
            <p className="mt-2">{p.sharedAt ? 'You changed the quotation. The buyer cannot see the new version yet.' : 'The buyer cannot accept yet. Check the products, prices and delivery, then share it.'}</p>
            <button type="button" className={button} disabled={act.isPending} onClick={() => act.mutate('share')}>
              <Icon className={`h-4 w-4 ${act.isPending ? 'animate-spin' : ''}`} /> Share in their app
            </button>
          </>
        ))}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
    </section>
  );
}
