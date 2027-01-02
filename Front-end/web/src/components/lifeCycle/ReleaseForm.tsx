'use client';

import { useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { danger, input, secondary } from '@/components/installerRequests/styles';
import { newRequestId } from './api';

/** A head or an admin lets the goods leave before the customer was called, and says why. */
export default function ReleaseForm({ busy, onSave, onCancel }: {
  busy: boolean; onSave: (requestId: string, reason: string) => void; onCancel: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const sent = useRef({ key: '', id: '' });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const text = reason.trim();
    setError(text ? '' : 'Write the reason.');
    if (!text) return;
    if (sent.current.key !== text) sent.current = { key: text, id: newRequestId() };
    onSave(sent.current.id, text);
  };
  return (
    <form noValidate aria-label="Allow dispatch without the call" className="space-y-2 rounded-lg border border-gray-200 bg-white p-3" onSubmit={submit}>
      <label htmlFor={id} className="block text-xs font-medium text-gray-700">Why may the goods leave before the call? Everyone on the order can read this.</label>
      <textarea id={id} className={input} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={danger}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Allow dispatch</button>
        <button type="button" disabled={busy} className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
