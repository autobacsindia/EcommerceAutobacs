'use client';

import { useState } from 'react';
import apiClient from '@/lib/api-client';
import { API_ENDPOINTS } from '@/lib/constants';

/** The customer's own cancel. Shown only while the server says it is allowed, and checked there again. */
export default function CancelPreOrder({ orderId, onDone }: { orderId: string; onDone?: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const cancel = async () => {
    setBusy(true);
    setError('');
    try {
      await apiClient.post(API_ENDPOINTS.PRE_ORDER_CANCEL(orderId), {});
      onDone?.();
    } catch (e) {
      setError((e as Error).message || 'We could not cancel it. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="mt-4 rounded-full border border-red-500/40 px-6 py-3 font-display font-bold text-red-600">
        Cancel pre-order
      </button>
    );
  }
  return (
    <div className="mt-4 rounded-xl border border-red-500/40 p-4 font-display text-sm text-ink">
      <p>Cancel this pre-order? You get back everything you paid, and your booking and locked price end.</p>
      {error && <p role="alert" className="mt-2 text-red-600">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" onClick={cancel} disabled={busy} className="rounded-full bg-red-600 px-5 py-2 font-bold text-white disabled:opacity-50">{busy ? 'Cancelling…' : 'Yes, cancel it'}</button>
        <button type="button" onClick={() => setAsking(false)} disabled={busy} className="rounded-full border border-ink/20 px-5 py-2 font-bold">Keep my booking</button>
      </div>
    </div>
  );
}
