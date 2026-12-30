'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { preOrderKeys, type StaffBooking } from './staffApi';

const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const plain = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800';
type Step = 'ready' | 'more-time' | 'keep-token';

/** The one next step on a booking. Each opens a small form; the server checks everything again. */
export default function StaffBookingActions({ booking: b }: { booking: StaffBooking }) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step | null>(null);
  const [freight, setFreight] = useState('');
  const [days, setDays] = useState('3');
  const [note, setNote] = useState('');
  const [sure, setSure] = useState(false);

  const save = useMutation({
    mutationFn: (s: Step) => apiClient.post(`/staff/pre-orders/${encodeURIComponent(b.id)}/${s}`, {
      ready: { freight: freight.trim(), note: note.trim() },
      'more-time': { days: Number(days), note: note.trim() },
      'keep-token': { note: note.trim(), confirm: sure },
    }[s]),
    onSuccess: () => { setStep(null); return queryClient.invalidateQueries({ queryKey: preOrderKeys.all }); },
  });
  const open = (s: Step) => { save.reset(); setNote(''); setSure(false); setStep(s); };

  if (!step) {
    if (!b.can.ready && !b.can.moreTime && !b.can.keepToken) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {b.can.ready && <button type="button" onClick={() => open('ready')} className="rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white">Ready to dispatch</button>}
        {b.can.moreTime && <button type="button" onClick={() => open('more-time')} className={plain}>Give more time</button>}
        {b.can.keepToken && <button type="button" onClick={() => open('keep-token')} className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700">Close and keep token</button>}
      </div>
    );
  }

  const needsNote = step !== 'ready' && note.trim().length < 3;
  const blocked = save.isPending || needsNote || (step === 'ready' && !freight.trim()) || (step === 'keep-token' && !sure);
  return (
    <form className="mt-3 space-y-3 rounded-lg bg-gray-50 p-3" onSubmit={(e) => { e.preventDefault(); if (!blocked) save.mutate(step); }}>
      {step === 'ready' && (
        <>
          <p className="text-sm text-gray-700">The customer will be asked to pay {rupees(b.balance)} plus the freight you enter, within 7 days.</p>
          <label className="block text-xs font-semibold text-gray-700">Freight, insurance and handling (₹). Write 0 if there is none.
            <input className={input} inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} />
          </label>
        </>
      )}
      {step === 'more-time' && (
        <label className="block text-xs font-semibold text-gray-700">How many more days? (1 to 30)
          <input className={input} type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
      )}
      {step === 'keep-token' && (
        <p className="text-sm text-red-800">This closes the booking. The customer does not get the {rupees(b.token)} token back and is told by email. This cannot be undone.</p>
      )}
      <label className="block text-xs font-semibold text-gray-700">{step === 'ready' ? 'Note for the team (optional)' : 'Reason'}
        <textarea className={input} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {step === 'keep-token' && (
        <label className="flex items-start gap-2 text-sm text-gray-800">
          <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          I have checked with the customer and the token will not be refunded.
        </label>
      )}
      {save.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(save.error, 'Could not save. Please try again.')}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={blocked} className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${step === 'keep-token' ? 'bg-red-700' : 'bg-gray-900'}`}>
          {save.isPending ? 'Saving…' : { ready: 'Ask for the balance', 'more-time': 'Give more time', 'keep-token': 'Close and keep token' }[step]}
        </button>
        <button type="button" onClick={() => setStep(null)} className={plain}>Back</button>
      </div>
    </form>
  );
}
