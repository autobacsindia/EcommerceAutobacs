'use client';

/**
 * Price corrections on one order: money sent back on a live order, either for one
 * product (a missed offer, a wrong price) or from the order's DELIVERY FEES.
 * Raise → approve → record how it was paid (bank / UPI / cash / cheque, or a refund
 * made in the Razorpay dashboard with its rfnd_ id).
 *
 * The server decides everything: what may be corrected and by how much
 * (`maxCorrection`), who may approve or pay (`can`), and what the order comes to
 * afterwards (the order's `net`). This form only sends requests; an amount typed here
 * is a request the server checks against its own ceiling.
 *
 * Idempotent: each opened form carries one `clientKey`, so a double click or a retried
 * request makes one record.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api';
import { priceCorrectionKeys } from '@/hooks/queries/keys';
import { formatRupees } from '@/lib/formatRupees';
import { formatLongDateIST } from '@/lib/datetime';
import { DateField } from '@/components/ui/DateField';

export const DELIVERY_FEE = 'delivery_fee';

export interface PriceCorrectionRow {
  id: string;
  sequence: number;
  lineId: string | null;
  lineName: string;
  deliveryFee?: boolean;
  amount: number;
  reason: string;
  reasonLabel: string;
  note: string;
  status: 'awaiting_approval' | 'approved' | 'paid' | 'rejected' | 'cancelled';
  raisedByName: string;
  raisedAt: string | null;
  decidedByName: string;
  decisionNote: string;
  payout: { method: string; methodLabel: string; reference: string; paidAt: string | null; recordedByName: string } | null;
  creditNoteNo: string;
  cancelReason: string;
  can: { approve: boolean; reject: boolean; pay: boolean; cancel: boolean };
}

export interface PriceCorrectionsView {
  corrections: PriceCorrectionRow[];
  lines: Array<{ lineId: string; name: string; units: number; paid: number; maxCorrection: number }>;
  deliveryFees?: { charged: number; maxCorrection: number };
  summary: { orderTotal: number; sentBack: number; toSend: number; stillRefundable: number };
  reasons: Array<{ value: string; label: string }>;
  payoutMethods?: Array<{ value: string; label: string }>;
  canRaise: boolean;
  /** Delivery fee refunds: Accounts (and the admin as overseer) only — the server decides. */
  canRaiseFees?: boolean;
}

const STATUS: Record<PriceCorrectionRow['status'], { label: string; cls: string }> = {
  awaiting_approval: { label: 'Waiting for approval', cls: 'bg-yellow-100 text-yellow-800' },
  approved: { label: 'Approved — to send', cls: 'bg-sky-100 text-sky-800' },
  paid: { label: 'Sent back', cls: 'bg-green-100 text-green-800' },
  rejected: { label: 'Rejected', cls: 'bg-gray-100 text-gray-700' },
  cancelled: { label: 'Cancelled', cls: 'bg-gray-100 text-gray-700' },
};

const money = (n: number) => formatRupees(n, { exact: true });
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
const serverMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || (e instanceof Error && e.message) || fallback;
const today = () => new Date().toISOString().slice(0, 10);

export default function OrderPriceCorrections({ orderId, onChanged, readOnly = false, decide = false }: {
  orderId: string;
  onChanged?: () => void;
  /**
   * View only: the admin order page. Accounts create refunds and record payouts from
   * their own panel (staff work order); the admin oversees and sees the records here.
   */
  readOnly?: boolean;
  /**
   * With `readOnly`: still offer Approve / Reject where the server allows them (the
   * admin as checker). Whoever raises a correction may not approve it, so with one
   * person in Accounts nothing they raise could ever be approved without this.
   * Raising, recording the payout and cancelling stay with Accounts.
   */
  decide?: boolean;
}) {
  const qc = useQueryClient();
  const base = `/staff/orders/${orderId}/price-corrections`;
  const query = useQuery({
    queryKey: priceCorrectionKeys.forOrder(orderId),
    queryFn: () => apiClient.get<PriceCorrectionsView & { success: boolean }>(base),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: priceCorrectionKeys.forOrder(orderId) });
    onChanged?.();
  };
  const [raising, setRaising] = useState(false);
  const [paying, setPaying] = useState<PriceCorrectionRow | null>(null);

  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'approve' | 'reject' | 'cancel'; body?: object }) =>
      apiClient.post(`${base}/${id}/${action}`, body || {}),
    onSuccess: () => { toast.success('Saved.'); refresh(); },
    onError: (e) => toast.error(serverMessage(e, 'Could not save. Reload the order and try again.')),
  });

  // Not allowed to see corrections (403) or nothing to show: render nothing.
  if (query.isError || !Array.isArray(query.data?.corrections)) return null;
  const v = query.data;
  const mayRaise = !readOnly && (v.canRaise || Boolean(v.canRaiseFees));
  if (!mayRaise && v.corrections.length === 0) return null;

  const askNote = (label: string) => {
    const note = window.prompt(label);
    return note && note.trim().length >= 5 ? note.trim() : null;
  };

  return (
    <section className="bg-white rounded-lg shadow" data-testid="price-corrections">
      <div className="p-6 border-b flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Money sent back</h2>
          <p className="text-xs text-gray-500">Price corrections and delivery fee refunds on this live order.</p>
        </div>
        {mayRaise && !raising && (
          <button type="button" onClick={() => setRaising(true)} className="rounded-lg border border-green-700 px-3 py-1.5 text-sm text-green-800 hover:bg-green-50">
            Send money back
          </button>
        )}
      </div>
      <div className="p-6 space-y-4">
        {raising && <RaiseForm view={v} base={base} onClose={() => setRaising(false)} onDone={() => { setRaising(false); refresh(); }} />}

        {v.corrections.length > 0 && (
          <ul className="divide-y">
            {v.corrections.map((c) => (
              <li key={c.id} className="py-3 text-sm" data-testid="price-correction-row">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {money(c.amount)} · {c.reasonLabel} · {c.deliveryFee ? 'Delivery fees' : c.lineName}
                  </span>
                  <span className={`rounded px-2 py-0.5 text-xs ${STATUS[c.status]?.cls || ''}`}>{STATUS[c.status]?.label || c.status}</span>
                </div>
                <p className="text-xs text-gray-500">
                  Raised by {c.raisedByName || '—'}{c.raisedAt ? ` on ${formatLongDateIST(c.raisedAt)}` : ''} — {c.note}
                  {c.decidedByName ? ` · decided by ${c.decidedByName}` : ''}{c.decisionNote ? ` (${c.decisionNote})` : ''}
                  {c.cancelReason ? ` · cancelled: ${c.cancelReason}` : ''}
                </p>
                {c.payout && (
                  <p className="text-xs text-gray-600">
                    Paid by {c.payout.methodLabel} (ref {c.payout.reference}){c.payout.paidAt ? ` on ${formatLongDateIST(c.payout.paidAt)}` : ''}
                    {c.payout.recordedByName ? `, recorded by ${c.payout.recordedByName}` : ''}{c.creditNoteNo ? ` · credit note ${c.creditNoteNo}` : ''}
                  </p>
                )}
                {(!readOnly || decide) && <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
                  {c.can.approve && (
                    <button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: c.id, action: 'approve' })}
                      className="rounded bg-green-700 px-3 py-1 text-xs text-white disabled:opacity-50">Approve</button>
                  )}
                  {!readOnly && c.can.pay && (
                    <button type="button" onClick={() => setPaying(c)} className="rounded bg-green-700 px-3 py-1 text-xs text-white">Record payout</button>
                  )}
                  {c.can.reject && (
                    <button type="button" disabled={act.isPending} onClick={() => {
                      const note = askNote('Why is it rejected? (at least 5 characters)');
                      if (note) act.mutate({ id: c.id, action: 'reject', body: { note } });
                    }} className="rounded border px-3 py-1 text-xs">Reject</button>
                  )}
                  {!readOnly && c.can.cancel && (
                    <button type="button" disabled={act.isPending} onClick={() => {
                      const reason = askNote('Why is it cancelled? (at least 5 characters)');
                      if (reason) act.mutate({ id: c.id, action: 'cancel', body: { reason } });
                    }} className="rounded border px-3 py-1 text-xs">Cancel</button>
                  )}
                </div>}
                {paying?.id === c.id && (
                  <PayForm correction={c} methods={v.payoutMethods || []} base={base}
                    onClose={() => setPaying(null)} onDone={() => { setPaying(null); refresh(); }} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function RaiseForm({ view, base, onClose, onDone }: { view: PriceCorrectionsView; base: string; onClose: () => void; onDone: () => void }) {
  // One key per opened form: a double click or a retry returns the same record.
  const [clientKey] = useState(newKey);
  const fees = view.canRaiseFees ? view.deliveryFees : undefined;
  const lines = view.canRaise ? view.lines : [];
  const firstLine = lines.find((l) => l.maxCorrection > 0);
  const [target, setTarget] = useState<string>(fees && fees.maxCorrection > 0 ? DELIVERY_FEE : firstLine?.lineId || '');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState(view.reasons[0]?.value || 'other');
  const [note, setNote] = useState('');
  const forFees = target === DELIVERY_FEE;
  const max = forFees ? fees?.maxCorrection ?? 0 : lines.find((l) => l.lineId === target)?.maxCorrection ?? 0;

  const raise = useMutation({
    mutationFn: () => apiClient.post(base, {
      clientKey,
      amount: Number(amount),
      note,
      ...(forFees ? { reason: DELIVERY_FEE } : { reason, lineId: target }),
    }),
    onSuccess: () => { toast.success('Sent for approval.'); onDone(); },
    onError: (e) => toast.error(serverMessage(e, 'Could not raise it. Reload the order and try again.')),
  });

  return (
    <form className="space-y-3 rounded-lg border p-4 text-sm" onSubmit={(e) => { e.preventDefault(); raise.mutate(); }} aria-label="Send money back">
      <label className="block">
        <span className="text-xs text-gray-600">For</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)} className="mt-1 w-full rounded border px-2 py-1.5">
          {fees && fees.charged > 0 && (
            <option value={DELIVERY_FEE} disabled={fees.maxCorrection <= 0}>
              Delivery fees (charged {money(fees.charged)}, up to {money(fees.maxCorrection)})
            </option>
          )}
          {lines.map((l) => (
            <option key={l.lineId} value={l.lineId} disabled={l.maxCorrection <= 0}>
              {l.name} (up to {money(l.maxCorrection)})
            </option>
          ))}
        </select>
      </label>
      {!forFees && (
        <label className="block">
          <span className="text-xs text-gray-600">Reason</span>
          <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded border px-2 py-1.5">
            {view.reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
      )}
      <label className="block">
        <span className="text-xs text-gray-600">Amount (₹, GST included) — up to {money(max)}</span>
        <input type="number" inputMode="decimal" min="1" step="0.01" max={max} required value={amount}
          onChange={(e) => setAmount(e.target.value)} className="mt-1 w-full rounded border px-2 py-1.5" />
      </label>
      <label className="block">
        <span className="text-xs text-gray-600">Note (staff only, at least 5 characters)</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} required minLength={5} maxLength={500}
          className="mt-1 w-full rounded border px-2 py-1.5" rows={2} />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={raise.isPending || !target} className="rounded bg-green-700 px-3 py-1.5 text-white disabled:opacity-50">
          {raise.isPending ? 'Sending…' : 'Send for approval'}
        </button>
        <button type="button" onClick={onClose} className="rounded border px-3 py-1.5">Close</button>
      </div>
    </form>
  );
}

function PayForm({ correction, methods, base, onClose, onDone }: {
  correction: PriceCorrectionRow; methods: Array<{ value: string; label: string }>; base: string; onClose: () => void; onDone: () => void;
}) {
  const [method, setMethod] = useState(methods.find((m) => m.value === 'bank_transfer')?.value || methods[0]?.value || 'bank_transfer');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState(today());
  const [creditNoteNo, setCreditNoteNo] = useState('');
  const viaRazorpay = method === 'razorpay';

  const pay = useMutation({
    mutationFn: () => apiClient.post(`${base}/${correction.id}/pay`, {
      method, reference: reference.trim(), paidAt, ...(creditNoteNo.trim() ? { creditNoteNo: creditNoteNo.trim() } : {}),
    }),
    onSuccess: () => { toast.success('Payout recorded.'); onDone(); },
    onError: (e) => toast.error(serverMessage(e, 'Could not record the payout. Reload the order and try again.')),
  });

  return (
    <form className="mt-3 space-y-3 rounded-lg border p-4 text-sm" aria-label="Record payout" onSubmit={(e) => { e.preventDefault(); pay.mutate(); }}>
      <p className="text-xs text-gray-600">Record how {money(correction.amount)} went back. Nothing is sent from here.</p>
      <label className="block">
        <span className="text-xs text-gray-600">How</span>
        <select value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1 w-full rounded border px-2 py-1.5">
          {methods.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-xs text-gray-600">{viaRazorpay ? 'Razorpay refund id (rfnd_…)' : 'Reference (UTR, cheque or receipt number)'}</span>
        <input value={reference} onChange={(e) => setReference(e.target.value)} required maxLength={120}
          pattern={viaRazorpay ? 'rfnd_[A-Za-z0-9]{6,40}' : undefined} className="mt-1 w-full rounded border px-2 py-1.5" />
      </label>
      <label className="block">
        <span className="text-xs text-gray-600">Date the money went back</span>
        <DateField value={paidAt} max={today()} onChange={(v) => setPaidAt(v)} className="mt-1 w-full rounded border px-2 py-1.5" />
      </label>
      <label className="block">
        <span className="text-xs text-gray-600">Credit note number (optional)</span>
        <input value={creditNoteNo} onChange={(e) => setCreditNoteNo(e.target.value)} maxLength={60} className="mt-1 w-full rounded border px-2 py-1.5" />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={pay.isPending} className="rounded bg-green-700 px-3 py-1.5 text-white disabled:opacity-50">
          {pay.isPending ? 'Saving…' : 'Record payout'}
        </button>
        <button type="button" onClick={onClose} className="rounded border px-3 py-1.5">Close</button>
      </div>
    </form>
  );
}
