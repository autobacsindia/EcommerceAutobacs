'use client';

import { CheckCircle2, XCircle } from 'lucide-react';
import { rupees } from './api';
import type { SlipReader } from './slipReader';

/**
 * The admin's screenshot-amount check, shown before "Pay" (owner, 2026-12-15).
 *
 * This mirrors the server (Back-end/server/services/payProofCheckService.js) so the
 * admin sees the answer early — the server checks again on submit with its own
 * amount and the signed read, so nothing here can be used to get round it.
 *
 *   read, same amount      → green "matches", Pay enabled
 *   read, other amount     → the owner's exact message, Pay disabled
 *   unreadable / reader off / no screenshot / foreign bill
 *                          → a reason box; Pay once a reason is typed (accounts see it)
 */

export const AMOUNT_MISMATCH = 'Payment amount does not match. Please check the screenshot and payment details.';
export const MIN_REASON = 5;

export type PayProofState =
  | { kind: 'reading' }
  | { kind: 'matched'; amount: number }
  | { kind: 'mismatch'; amount: number }
  | { kind: 'reason'; why: string };

const paise = (n: number) => Math.round(n * 100);

export function payProofState({ slip, hasFiles, expectedAmount, foreign = false }: {
  slip: Pick<SlipReader, 'state' | 'fields'>;
  hasFiles: boolean;
  expectedAmount: number;
  foreign?: boolean;
}): PayProofState {
  if (hasFiles && slip.state === 'reading') return { kind: 'reading' };
  const amount = slip.fields?.amount ?? null;
  if (hasFiles && amount != null && !foreign) {
    return paise(amount) === paise(expectedAmount) ? { kind: 'matched', amount } : { kind: 'mismatch', amount };
  }
  if (foreign) return { kind: 'reason', why: 'This is a foreign-currency bill, so the screenshot is checked by hand.' };
  if (!hasFiles) return { kind: 'reason', why: 'No payment screenshot attached (e.g. cash).' };
  return { kind: 'reason', why: 'The amount on the screenshot could not be read.' };
}

/** Whether "Pay" may be pressed for this state and typed reason. */
export const payProofAllows = (s: PayProofState, reason: string) =>
  s.kind === 'matched' || (s.kind === 'reason' && reason.trim().length >= MIN_REASON);

export default function PayProofCheck({ state, expectedAmount, reason, onReason }: {
  state: PayProofState;
  expectedAmount: number;
  reason: string;
  onReason: (v: string) => void;
}) {
  if (state.kind === 'reading') return null; // SlipReadStatus shows "Reading…"
  if (state.kind === 'matched') {
    return (
      <p role="status" className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
        <CheckCircle2 className="h-4 w-4 shrink-0" /> Screenshot shows {rupees(state.amount)} — matches the {rupees(expectedAmount)} to pay.
      </p>
    );
  }
  if (state.kind === 'mismatch') {
    return (
      <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        <p className="flex items-center gap-2 font-semibold"><XCircle className="h-4 w-4 shrink-0" /> {AMOUNT_MISMATCH}</p>
        <p className="mt-0.5 pl-6 text-xs">Screenshot: {rupees(state.amount)} · To pay: {rupees(expectedAmount)}</p>
      </div>
    );
  }
  return (
    <label className="block rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      {state.why} Type why you are sure this payment of {rupees(expectedAmount)} is right — accounts will see it.
      <textarea aria-label="Why the amount was checked by hand" className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-gray-900"
        rows={2} maxLength={300} value={reason} onChange={(e) => onReason(e.target.value)}
        placeholder="e.g. Photo is blurry — checked ₹ amount in the HDFC statement" />
    </label>
  );
}

/** For accounts on a paid request: how the screenshot amount was checked, in one line. */
export function proofCheckText(check?: { status: 'matched' | 'manual'; amountRead?: number | null; reason?: string } | null): string {
  if (!check) return '';
  if (check.status === 'matched') return `Amount ${check.amountRead != null ? `${rupees(check.amountRead)} ` : ''}matched the screenshot`;
  return `⚠️ Checked by hand: “${check.reason || ''}”`;
}
