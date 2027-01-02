'use client';

import { useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DateField } from '@/components/ui/DateField';
import { input, primary, secondary } from '@/components/installerRequests/styles';
import { newRequestId, type CallInput, type CustomerCall } from './api';

const label = 'mb-1 block text-xs font-medium text-gray-700';

/** What GTM writes down after calling the customer. The server checks all of it again. */
export default function CallForm({ call, busy, onSave, onCancel }: {
  call: CustomerCall | null; busy: boolean; onSave: (requestId: string, input: CallInput) => void; onCancel: () => void;
}) {
  const id = useId();
  const [needs, setNeeds] = useState(call?.needs ?? '');
  const [fitting, setFitting] = useState<boolean | null>(call?.fitting ?? null);
  const [handoverDate, setDate] = useState(call?.handoverDate ?? '');
  const [error, setError] = useState('');
  // One id per filled form: the same answers sent again are the same save, new answers a new one.
  const sent = useRef({ key: '', id: '' });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!needs.trim()) return setError('Write what the customer needs.');
    if (fitting === null) return setError('Choose whether the customer wants us to arrange fitting.');
    if (!handoverDate) return setError('Choose the handover date agreed with the customer.');
    setError('');
    const answers = { needs: needs.trim(), fitting, handoverDate };
    const key = JSON.stringify(answers);
    if (sent.current.key !== key) sent.current = { key, id: newRequestId() };
    return onSave(sent.current.id, answers);
  };

  return (
    <form noValidate aria-label="Customer call" className="space-y-3 rounded-lg border border-gray-200 bg-white p-3" onSubmit={submit}>
      <div>
        <label className={label} htmlFor={`${id}-needs`}>What the customer needs</label>
        <textarea id={`${id}-needs`} className={input} rows={2} maxLength={500} value={needs} onChange={(e) => setNeeds(e.target.value)}
          placeholder="Car, colour, anything special they asked for" />
      </div>
      <fieldset>
        <legend className={label}>Should we arrange fitting?</legend>
        <div className="flex flex-wrap gap-4">
          {[{ value: true, text: 'Yes, find an installer' }, { value: false, text: 'No, only the product' }].map((o) => (
            <label key={String(o.value)} className="flex cursor-pointer items-center gap-2 text-sm text-gray-900">
              <input type="radio" name={`${id}-fitting`} checked={fitting === o.value} onChange={() => setFitting(o.value)} /> {o.text}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label className={label} htmlFor={`${id}-date`}>Handover date agreed with the customer</label>
        <DateField id={`${id}-date`} className={input} value={handoverDate} onChange={setDate} />
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primary}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Save the call</button>
        <button type="button" disabled={busy} className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
