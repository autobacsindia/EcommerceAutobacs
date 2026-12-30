'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Copy, Loader2, MessageCircle, PackageCheck, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { copyText } from '@/components/ui/CopyId';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { useFeature } from '@/lib/features/useFeature';
import { PREORDER_PLAIN_RULE } from '@/lib/legal/preOrderTerms';
import { PREORDER_FLAG } from '@/lib/preorder/preOrderSwitch';
import { whatsappNumber } from './PaymentLinkCard';
import { approvalBlocks, errorMessage, rupees, type OnOrderStep, type Quotation } from './types';

/** Back-end config/preOrder.js MAX_EXPECTED_DAYS; the server is the one that refuses. */
const MAX_DAYS = 730;
const day = (addDays: number) => new Date(Date.now() + addDays * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export const onOrderMessage = (q: Quotation) => [
  `Hi ${q.customer.name.trim().split(/\s+/)[0] || 'there'}, your booking for ${q.items[0].name} (${rupees(q.totalAmount)}) is ready.`,
  PREORDER_PLAIN_RULE,
  `Please read the terms and book here: ${q.onOrder?.link}`,
].join('\n');

function Step({ name, step, waiting }: { name: string; step: OnOrderStep | null; waiting: boolean }) {
  const Icon = step ? (step.decision === 'approved' ? CheckCircle2 : XCircle) : Clock;
  return (
    <li className="flex items-start gap-2">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${step?.decision === 'approved' ? 'text-green-700' : step ? 'text-red-700' : 'text-gray-400'}`} />
      <span>
        <strong>{name}:</strong>{' '}
        {step ? `${step.decision} by ${step.byName || 'staff'} on ${formatDateTimeIST(step.at)}${step.note ? ` (${step.note})` : ''}` : waiting ? 'waiting for a decision' : 'not yet'}
      </span>
    </li>
  );
}

/**
 * "On-order": sell an item that is coming later. Procurement approves, then Accounts, then
 * the customer gets a private link to read the terms and pay 50%. The server decides all of it.
 */
export default function OnOrderPanel({ quote, onChanged }: { quote: Quotation; onChanged?: () => void }) {
  const on = useFeature('storefront', PREORDER_FLAG, false);
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [expectedBy, setExpectedBy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const o = quote.onOrder;
  const send = useMutation({
    mutationFn: () => apiClient.post(`/staff/sales/quotations/${encodeURIComponent(quote.id)}/on-order`, { expectedBy, note: note.trim() }),
    onSuccess: () => {
      setError('');
      setAsking(false);
      queryClient.invalidateQueries({ queryKey: staffKeys.quotations() });
      onChanged?.();
    },
    onError: (e) => setError(errorMessage(e, 'Could not send it for approval.')),
  });

  const mayAsk = on && quote.status === 'open' && (!o || o.status === 'rejected');
  if (!o && (!mayAsk || quote.partner || approvalBlocks(quote.approval))) return null;
  const single = quote.items.length === 1 && quote.items[0].quantity === 1;

  return (
    <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950" data-testid="on-order">
      <p className="flex items-center gap-2 font-semibold"><PackageCheck className="h-4 w-4" /> {o ? `On-order booking, expected by ${formatDateIST(o.expectedBy)}` : 'Is this item coming later?'}</p>
      {!o && <p className="mt-1">Send it as on-order. Procurement approves it, then Accounts. The customer then gets a link to pay 50% ({rupees(quote.totalAmount / 2)}); the rest is paid before dispatch.</p>}

      {o && (
        <ul className="mt-2 space-y-1">
          <Step name="Procurement" step={o.procurement} waiting={o.status === 'procurement'} />
          <Step name="Accounts" step={o.accounts} waiting={o.status === 'accounts'} />
        </ul>
      )}
      {o && ['procurement', 'accounts'].includes(o.status) && <p className="mt-2">Do not promise this to the customer yet. Editing the quotation starts the approvals again.</p>}
      {o?.status === 'approved' && quote.status === 'open' && o.link && (
        <div className="mt-3 space-y-2">
          <p>Approved. Send the customer their link. They must book by {formatDateTimeIST(quote.validUntil)}.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={async () => { if (await copyText(o.link!)) toast.success('Link copied'); else toast.error('Could not copy the link'); }}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800"><Copy className="h-4 w-4" /> Copy customer link</button>
            {quote.customer.phone && (
              <a href={`https://wa.me/${whatsappNumber(quote.customer.phone)}?text=${encodeURIComponent(onOrderMessage(quote))}`} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 font-medium text-gray-800 hover:bg-gray-50"><MessageCircle className="h-4 w-4 text-green-600" /> Send link on WhatsApp</a>
            )}
          </div>
        </div>
      )}
      {o?.status === 'rejected' && <p className="mt-2">Not approved. Edit the quotation, or send it again with more detail.</p>}

      {mayAsk && !single && <p className="mt-2 font-medium">An on-order booking is for one item, quantity 1. Make a separate quotation for each.</p>}
      {mayAsk && single && !asking && (
        <button type="button" onClick={() => setAsking(true)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800">
          {o ? 'Send again' : 'On-order booking'}
        </button>
      )}
      {mayAsk && single && asking && (
        <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
          <div>
            <label htmlFor="on-order-date" className="block font-medium">When do we expect the item?</label>
            <input id="on-order-date" type="date" required min={day(0)} max={day(MAX_DAYS)} value={expectedBy} onChange={(e) => setExpectedBy(e.target.value)} className="mt-1 rounded-lg border border-gray-300 bg-white px-3 py-2" />
            <p className="mt-1 text-xs">The customer sees this date before paying. If we have not dispatched within 120 days, or by this date if it is later, they may cancel for a full refund. Moving the date later does not change that.</p>
          </div>
          <div>
            <label htmlFor="on-order-note" className="block font-medium">Note for Procurement and Accounts (optional)</label>
            <input id="on-order-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2" />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={send.isPending || !expectedBy} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
              {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Send for approval
            </button>
            <button type="button" onClick={() => setAsking(false)} className="rounded-lg border border-gray-300 bg-white px-4 py-2 font-medium text-gray-800">Back</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
    </div>
  );
}
