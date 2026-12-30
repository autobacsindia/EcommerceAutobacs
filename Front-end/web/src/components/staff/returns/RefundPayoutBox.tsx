'use client';

/**
 * Bank-transfer / cash return refunds paid by the admin (owner, 2026-12-05).
 *
 *   PayoutForm     Accounts types the customer's bank details and sends the refund to the
 *                  admin. The amount is the server's preview figure — never typed here —
 *                  and the server recomputes it again.
 *   PayoutWaiting  While it waits: Accounts may edit or cancel it; the admin sees the
 *                  details (full account number on request), pays from the bank and
 *                  records the UTR — or sends it back with a reason.
 *
 * Nothing is optimistic: every button goes to the server and the screen shows its answer.
 * The account number is masked unless the admin / accounts asks to see it, is never put
 * in a URL, and is dropped from memory when this box closes.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import type { Payout, ReturnDetail } from './types';
import { danger, input, primary, secondary } from './ui';
import { quoted, showActionMessage } from '@/components/ui/ActionMessage';
import { DateField } from '@/components/ui/DateField';

export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^\d{6,18}$/;
const UPI_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.]{1,63}$/;

const newFormKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

const label = 'block text-xs font-semibold text-gray-700';
const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, 18);

type Bank = { accountName: string; accountNumber: string; accountNumberConfirm: string; ifsc: string; bankName: string; upiId: string };

/** What is wrong with the form, in the order it reads — or '' when it can be sent. The server checks again. */
export function bankProblem(b: Bank): string {
  if (b.accountName.trim().length < 2) return 'Enter the account holder\'s name.';
  if (!ACCOUNT_RE.test(b.accountNumber)) return 'The account number should be 6 to 18 digits.';
  if (b.accountNumber !== b.accountNumberConfirm) return 'The two account numbers do not match.';
  if (!IFSC_RE.test(b.ifsc.trim().toUpperCase())) return 'The IFSC is 11 characters, like SBIN0001234 (the 5th is a zero).';
  if (b.bankName.trim().length < 2) return 'Enter the bank\'s name.';
  if (b.upiId.trim() && !UPI_RE.test(b.upiId.trim())) return 'That UPI ID does not look right (like name@okaxis).';
  return '';
}

/** One message per return's refund request: each step replaces the one before. Never the bank details. */
const say = (r: ReturnDetail, title: string, detail: string, next?: string) =>
  showActionMessage({ id: `return-payout:${r.id}`, title: `${title} for return ${r.ref}`, detail, next });

const invalidate = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: staffKeys.returns() });

/** Accounts: the customer's bank details → "Send to admin for payment". Also the edit form. */
export function PayoutForm({ r, amount, serviceLines, creditNoteNo, editing = null, onDone }: {
  r: ReturnDetail;
  /** The server's refund figure on screen. */
  amount: number;
  serviceLines: string[];
  creditNoteNo: string;
  /** Editing the request that waits: its rev (the admin pays the version they looked at). */
  editing?: Payout | null;
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  const from = editing ?? r.payout ?? null; // a sent-back request prefills (never the number)
  const [bank, setBank] = useState<Bank>({
    accountName: from?.accountName ?? '', accountNumber: '', accountNumberConfirm: '',
    ifsc: from?.ifsc ?? '', bankName: from?.bankName ?? '', upiId: from?.upiId ?? '',
  });
  // One key per form open: a double click or a replay makes one request.
  const [formKey] = useState(newFormKey);
  const set = (k: keyof Bank) => (e: React.ChangeEvent<HTMLInputElement>) => setBank((b) => ({
    ...b, [k]: k === 'accountNumber' || k === 'accountNumberConfirm' ? digitsOnly(e.target.value) : e.target.value,
  }));
  const problem = bankProblem(bank);

  const send = useMutation({
    mutationFn: () => apiClient.post(`/staff/returns/${r.id}/payout`, {
      ...bank,
      ifsc: bank.ifsc.trim().toUpperCase(),
      serviceLines: serviceLines.map((orderItemId) => ({ orderItemId })),
      creditNoteNo: creditNoteNo.trim() || undefined,
      expectedAmount: amount,
      formKey,
      ...(editing && { rev: editing.rev }),
    }),
    onSuccess: () => {
      if (editing) say(r, 'Bank details changed', `The refund is still ${rupees(amount)}.`, 'the admin checks the new details before paying.');
      else say(r, 'Refund sent to the admin', `${rupees(amount)} by bank transfer. The customer has not been paid yet.`, 'the admin pays it from the bank and records it here.');
      setBank((b) => ({ ...b, accountNumber: '', accountNumberConfirm: '' }));
      onDone?.();
    },
    onSettled: () => invalidate(qc),
  });

  return (
    <form className="space-y-2 rounded border border-blue-200 bg-white p-2" aria-label="Customer's bank details"
      onSubmit={(e) => { e.preventDefault(); if (!problem) send.mutate(); }}>
      <p className="text-xs font-semibold text-gray-900">{editing ? 'Change the bank details' : 'Customer\'s bank account — the admin pays the refund to this'}</p>
      <label className={label}>Account holder name
        <input className={input} autoComplete="off" maxLength={120} value={bank.accountName} onChange={set('accountName')} />
      </label>
      <label className={label}>Account number
        <input className={input} inputMode="numeric" autoComplete="off" value={bank.accountNumber} onChange={set('accountNumber')} />
      </label>
      <label className={label}>Account number again
        <input className={input} inputMode="numeric" autoComplete="off" value={bank.accountNumberConfirm} onChange={set('accountNumberConfirm')}
          onPaste={(e) => e.preventDefault()} />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className={label}>IFSC
          <input className={`${input} uppercase`} autoComplete="off" maxLength={11} placeholder="e.g. SBIN0001234" value={bank.ifsc} onChange={set('ifsc')} />
        </label>
        <label className={label}>Bank name
          <input className={input} autoComplete="off" maxLength={120} value={bank.bankName} onChange={set('bankName')} />
        </label>
      </div>
      <label className={label}>UPI ID (optional)
        <input className={input} autoComplete="off" maxLength={100} placeholder="e.g. name@okaxis" value={bank.upiId} onChange={set('upiId')} />
      </label>
      {problem && (bank.accountNumber || bank.accountNumberConfirm || bank.ifsc) && <p className="text-xs text-amber-800">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={Boolean(problem) || send.isPending || amount <= 0}>
          {send.isPending ? 'Sending…' : editing ? 'Save the new details' : `Send ${rupees(amount)} to admin for payment`}
        </button>
        {onDone && editing && <button type="button" className={secondary} disabled={send.isPending} onClick={onDone}>Back</button>}
      </div>
      {send.isError && <p role="alert" className="text-xs text-red-700">{errorMessage(send.error, 'Could not send it. Please try again.')}</p>}
    </form>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (v ? <div className="flex justify-between gap-4"><span className="text-gray-600">{k}</span><span className="text-right font-medium text-gray-900">{v}</span></div> : null);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** The request waiting for the admin: what is to be paid, and the next step for this person. */
export function PayoutWaiting({ r, payout }: { r: ReturnDetail; payout: Payout }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [full, setFull] = useState<string | null>(null);
  const [via, setVia] = useState<'bank_transfer' | 'upi'>('bank_transfer');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  const reveal = useMutation({
    mutationFn: () => apiClient.post<{ success: boolean; bank: { accountNumber: string } }>(`/staff/returns/${r.id}/payout/reveal`, {}),
    onSuccess: (res) => setFull(res.bank.accountNumber),
  });
  const pay = useMutation({
    mutationFn: () => apiClient.post(`/staff/returns/${r.id}/payout/pay`, { reference: reference.trim(), paidAt: paidAt || undefined, via, rev: payout.rev }),
    onSuccess: () => say(r, 'Refund payment recorded', `${rupees(payout.amount)} paid to ${payout.accountName}. The refund is complete.`),
    onSettled: () => { setConfirming(false); invalidate(qc); },
  });
  const reject = useMutation({
    mutationFn: () => apiClient.post(`/staff/returns/${r.id}/payout/reject`, { reason: reason.trim(), rev: payout.rev }),
    onSuccess: () => say(r, 'Refund sent back to Accounts', `${rupees(payout.amount)}, not paid. Reason: ${quoted(reason)}.`, 'Accounts fixes it and sends it again.'),
    onSettled: () => invalidate(qc),
  });
  const cancel = useMutation({
    mutationFn: () => apiClient.post(`/staff/returns/${r.id}/payout/cancel`, { rev: payout.rev }),
    onSuccess: () => say(r, 'Refund request cancelled', `The admin will not pay this ${rupees(payout.amount)}.`, 'the refund is still due. Accounts can send it again.'),
    onSettled: () => invalidate(qc),
  });
  const busy = pay.isPending || reject.isPending || cancel.isPending;

  if (editing) {
    return <PayoutForm r={r} amount={payout.amount} serviceLines={payout.serviceLines} creditNoteNo={payout.creditNoteNo} editing={payout} onDone={() => setEditing(false)} />;
  }

  return (
    <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs" aria-label="Waiting for admin payment">
      <p className="text-sm font-semibold text-amber-900">Waiting for admin payment — {rupees(payout.amount)} by bank transfer</p>
      <div className="space-y-0.5 rounded bg-white p-2">
        <Row k="Account holder" v={payout.accountName} />
        <Row k="Account number" v={full ?? payout.accountNumber} />
        <Row k="IFSC" v={payout.ifsc} />
        <Row k="Bank" v={payout.bankName} />
        <Row k="UPI ID" v={payout.upiId} />
        <Row k="GST credit note" v={payout.creditNoteNo} />
        <Row k="Sent by" v={`${payout.requestedByName}${payout.requestedAt ? `, ${when(payout.requestedAt)}` : ''}`} />
      </div>
      {!full && (
        <button type="button" className={secondary} disabled={reveal.isPending} onClick={() => reveal.mutate()}>
          {reveal.isPending ? 'Loading…' : 'Show full account number'}
        </button>
      )}
      {reveal.isError && <p role="alert" className="text-red-700">{errorMessage(reveal.error, 'Could not show it.')}</p>}

      {payout.can.pay && (
        <div className="space-y-2 rounded border border-gray-200 bg-white p-2">
          <p className="font-semibold text-gray-900">Paid it from the bank? Record it.</p>
          <label className={label}>How you paid
            <select className={input} value={via} onChange={(e) => { setConfirming(false); setVia(e.target.value as 'bank_transfer' | 'upi'); }}>
              <option value="bank_transfer">Bank transfer / NEFT / IMPS</option>
              <option value="upi">UPI</option>
            </select>
          </label>
          <label className={label}>UTR / reference (required)
            <input className={input} placeholder="e.g. UTR 412345678901" value={reference} onChange={(e) => { setConfirming(false); setReference(e.target.value); }} />
          </label>
          <label className={label}>Date paid
            <DateField className={input} value={paidAt} onChange={(v) => setPaidAt(v)} />
          </label>
          {confirming ? (
            <div className="space-y-2" role="group" aria-label="Confirm the payment">
              <p className="font-semibold text-amber-900">Record {rupees(payout.amount)} as paid to {payout.accountName} ({payout.accountNumber}), ref {reference.trim()}? Only once the money has left the bank.</p>
              <div className="flex gap-2">
                <button type="button" className={primary} disabled={busy} onClick={() => pay.mutate()}>{pay.isPending ? 'Saving…' : `Yes, record ${rupees(payout.amount)}`}</button>
                <button type="button" className={secondary} disabled={busy} onClick={() => setConfirming(false)}>Back</button>
              </div>
            </div>
          ) : (
            <button type="button" className={primary} disabled={busy || reference.trim().length < 4} onClick={() => setConfirming(true)}>
              I&apos;ve paid {rupees(payout.amount)} — record it
            </button>
          )}
          {pay.isError && <p role="alert" className="text-red-700">{errorMessage(pay.error, 'Could not record the payment.')}</p>}
        </div>
      )}

      {payout.can.reject && (rejecting ? (
        <div className="space-y-2 rounded border border-gray-200 bg-white p-2">
          <label className={label}>Why are you sending it back? (Accounts sees this)
            <textarea className={input} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={danger} disabled={busy || reason.trim().length < 3} onClick={() => reject.mutate()}>Send back to Accounts</button>
            <button type="button" className={secondary} disabled={busy} onClick={() => setRejecting(false)}>Back</button>
          </div>
        </div>
      ) : (
        <button type="button" className={danger} disabled={busy} onClick={() => setRejecting(true)}>Send back to Accounts</button>
      ))}
      {reject.isError && <p role="alert" className="text-red-700">{errorMessage(reject.error, 'Could not send it back.')}</p>}

      {!payout.can.pay && <p className="text-amber-900">The admin pays this from the bank and records the UTR — the refund then completes here.</p>}
      {!payout.can.pay && payout.revealedAt && (
        <p className="font-semibold text-amber-900">
          Admin is paying this{payout.revealedByName ? ` (${payout.revealedByName})` : ''} — it can no longer be edited or cancelled here. Ask the admin to send it back if something is wrong.
        </p>
      )}
      {(payout.can.edit || payout.can.cancel) && (
        <div className="flex flex-wrap gap-2">
          {payout.can.edit && <button type="button" className={secondary} disabled={busy} onClick={() => setEditing(true)}>Edit bank details</button>}
          {payout.can.cancel && (
            <button type="button" className={secondary} disabled={busy}
              onClick={() => { if (window.confirm('Cancel this request? The admin will not pay it.')) cancel.mutate(); }}>
              Cancel request
            </button>
          )}
        </div>
      )}
      {cancel.isError && <p role="alert" className="text-red-700">{errorMessage(cancel.error, 'Could not cancel it.')}</p>}
    </div>
  );
}
