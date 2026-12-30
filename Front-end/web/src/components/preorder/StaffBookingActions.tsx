'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { preOrderKeys, type StaffBooking } from './staffApi';

const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const TONE = {
  main: 'bg-gray-900 text-white',
  plain: 'border border-gray-300 bg-white text-gray-800',
  danger: 'border border-red-300 bg-white text-red-700',
};
const button = (tone: keyof typeof TONE) => `rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${TONE[tone]}`;

/** One thing staff can do. `value` is the single amount, number or reference it asks for. */
interface Action {
  path: string;
  can: keyof StaffBooking['can'];
  label: string;
  tone: keyof typeof TONE;
  text?: (b: StaffBooking) => string;
  value?: { field: string; label: string; start?: string; mode?: 'decimal' | 'numeric' | 'text' };
  note?: { label: string; optional?: boolean };
  tick?: string;
}

const ACTIONS: readonly Action[] = [
  {
    path: 'ready', can: 'ready', label: 'Ready to dispatch', tone: 'main',
    text: (b) => `The customer will be asked to pay ${rupees(b.balance)} plus the freight you enter, within 7 days.`,
    value: { field: 'freight', label: 'Freight, insurance and handling (₹). Write 0 if there is none.', mode: 'decimal' },
    note: { label: 'Note for the team (optional)', optional: true },
  },
  {
    path: 'refund', can: 'refund', label: 'Send refund', tone: 'main',
    text: (b) => `Razorpay sends ${rupees(b.refund?.amount ?? 0)} back to the way the customer paid. This cannot be undone.`,
  },
  {
    path: 'refund', can: 'recordRefund', label: 'Refunded another way', tone: 'plain',
    text: (b) => `Only if you have already sent ${rupees(b.refund?.amount ?? 0)} yourself, for example by bank transfer.`,
    value: { field: 'reference', label: 'UTR or receipt number', mode: 'text' },
  },
  {
    path: 'more-time', can: 'moreTime', label: 'Give more time', tone: 'plain',
    value: { field: 'days', label: 'How many more days? (1 to 30)', start: '3', mode: 'numeric' },
    note: { label: 'Reason' },
  },
  {
    path: 'extend', can: 'extend', label: 'Give a later date', tone: 'plain',
    text: (b) => (b.refundDateFixed
      ? 'Tells the customer the new expected date. Their full-refund date does not move.'
      : 'Only for something outside our control, such as a port strike or a customs delay.'),
    value: { field: 'days', label: 'How many more days? (1 to 120)', mode: 'numeric' },
    note: { label: 'What happened? The customer reads this.' },
  },
  {
    path: 'cancel', can: 'cancel', label: 'Cancel and refund', tone: 'danger',
    text: (b) => `This cancels the booking and refunds everything ${b.customer.name || 'the customer'} paid. This cannot be undone.`,
    note: { label: 'Reason' }, tick: 'Yes, cancel this booking with a full refund.',
  },
  {
    path: 'keep-token', can: 'keepToken', label: 'Close and keep token', tone: 'danger',
    text: (b) => `This closes the booking. The customer does not get the ${rupees(b.token)} token back and is told by email. This cannot be undone.`,
    note: { label: 'Reason' }, tick: 'I have checked with the customer and the token will not be refunded.',
  },
];

/** The next steps on a booking. Each opens a small form; the server checks everything again. */
export default function StaffBookingActions({ booking: b }: { booking: StaffBooking }) {
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action | null>(null);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [sure, setSure] = useState(false);

  const save = useMutation({
    mutationFn: (a: Action) => apiClient.post(`/staff/pre-orders/${encodeURIComponent(b.id)}/${a.path}`, {
      ...(a.value && { [a.value.field]: a.value.mode === 'numeric' ? Number(value) : value.trim() }),
      ...(a.note && { note: note.trim() }),
      ...(a.tick && { confirm: sure }),
    }),
    onSuccess: () => { setAction(null); },
    // After a failure too: part of a refund may have gone through.
    onSettled: () => queryClient.invalidateQueries({ queryKey: preOrderKeys.all }),
  });

  if (!action) {
    const open = ACTIONS.filter((a) => b.can[a.can]);
    if (!open.length) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {open.map((a) => (
          <button key={a.can} type="button" className={button(a.tone)}
            onClick={() => { save.reset(); setValue(a.value?.start ?? ''); setNote(''); setSure(false); setAction(a); }}>{a.label}</button>
        ))}
      </div>
    );
  }

  const blocked = save.isPending || (!!action.value && !value.trim()) || (!!action.tick && !sure)
    || (!!action.note && !action.note.optional && note.trim().length < 3);
  return (
    <form className="mt-3 space-y-3 rounded-lg bg-gray-50 p-3" onSubmit={(e) => { e.preventDefault(); if (!blocked) save.mutate(action); }}>
      {action.text && <p className={`text-sm ${action.tone === 'danger' ? 'text-red-800' : 'text-gray-700'}`}>{action.text(b)}</p>}
      {action.value && (
        <label className="block text-xs font-semibold text-gray-700">{action.value.label}
          <input className={input} inputMode={action.value.mode} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      )}
      {action.note && (
        <label className="block text-xs font-semibold text-gray-700">{action.note.label}
          <textarea className={input} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {action.tick && (
        <label className="flex items-start gap-2 text-sm text-gray-800">
          <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />{action.tick}
        </label>
      )}
      {save.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(save.error, 'Could not save. Please try again.')}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={blocked} className={button(action.tone === 'danger' ? 'danger' : 'main')}>{save.isPending ? 'Saving…' : action.label}</button>
        <button type="button" onClick={() => setAction(null)} className={button('plain')}>Back</button>
      </div>
    </form>
  );
}
