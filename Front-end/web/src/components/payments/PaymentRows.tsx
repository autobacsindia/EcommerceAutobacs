'use client';

import { Plus, Trash2 } from 'lucide-react';
import { DateField } from '@/components/ui/DateField';
import { formatDateIST } from '@/lib/datetime';

/**
 * One bank transfer can be paid in pieces — ₹1,00,000 by NEFT, then ₹85,000 by
 * UPI — each with its own UTR, amount and date (Back-end bankTransferService
 * cleanPayments). The rows must add up to the full amount; the server checks it
 * again to the paisa, so the totals here are only a hint while typing.
 */

/** Same as the server's MAX_PAYMENT_ROWS. */
export const MAX_PAYMENT_ROWS = 5;

/** A row as typed (strings, so a half-typed amount stays as typed). */
export type PaymentRowInput = { reference: string; amount: string; paidOn: string };
/** A row as the server returns it. */
export type PaymentRow = { reference: string; amount: number; paidOn: string };

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const paise = (v: string | number) => Math.round(Number(v) * 100);

/** "₹5,000 short" / "₹5,000 too much" / null when the rows add up to `total`. */
export function rowsProblem(rows: { amount: string | number }[], total: number): string | null {
  if (rows.some((r) => !(Number(r.amount) > 0))) return 'Enter the amount of every payment.';
  const sum = rows.reduce((acc, r) => acc + paise(r.amount), 0);
  const want = paise(total);
  if (sum === want) return null;
  return sum < want
    ? `The payments add up to ${inr(sum / 100)} — ${inr((want - sum) / 100)} short of ${inr(total)}.`
    : `The payments add up to ${inr(sum / 100)} — ${inr((sum - want) / 100)} more than ${inr(total)}.`;
}

/** What the server reads: `payments` as [{ reference, amount, paidOn }]. */
export const toPayload = (rows: PaymentRowInput[]) =>
  rows.map((r) => ({ reference: r.reference.trim(), amount: Number(r.amount), paidOn: r.paidOn }));

const box = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100';

/**
 * Rows to type: UTR, amount and date each, with remove. `first` is the number the
 * first row shows (2 when the form already has its own first payment above).
 */
export function PaymentRowsEditor({ rows, onChange, max, first = 1, today, minRows = 0 }: {
  rows: PaymentRowInput[];
  onChange: (rows: PaymentRowInput[]) => void;
  max: number;
  first?: number;
  today: string;
  /** Rows that cannot be removed (1 when this list is the whole entry). */
  minRows?: number;
}) {
  const set = (i: number, patch: Partial<PaymentRowInput>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-3">
      {rows.map((r, i) => (
        <fieldset key={i} className="grid gap-2 rounded-lg border border-gray-200 bg-white p-3 sm:grid-cols-[1fr_9rem_10rem_auto] sm:items-end">
          <legend className="px-1 text-xs font-semibold text-gray-700">Payment {first + i}</legend>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">UTR / reference</span>
            <input value={r.reference} onChange={(e) => set(i, { reference: e.target.value })} required maxLength={40}
              autoComplete="off" aria-label={`Payment ${first + i} UTR`} className={box} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Amount (₹)</span>
            <input value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} required inputMode="decimal"
              aria-label={`Payment ${first + i} amount`} className={box} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Date paid</span>
            <DateField value={r.paidOn} max={today} onChange={(v) => set(i, { paidOn: v })} required className={box} />
          </label>
          {rows.length > minRows ? (
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove payment ${first + i}`}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-gray-300 px-2 text-gray-600 hover:bg-gray-50">
              <Trash2 className="h-4 w-4" />
            </button>
          ) : <span />}
        </fieldset>
      ))}
      {rows.length < max && (
        <button type="button" onClick={() => onChange([...rows, { reference: '', amount: '', paidOn: today }])}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-800 hover:underline">
          <Plus className="h-4 w-4" /> Add another payment
        </button>
      )}
    </div>
  );
}

/** A transfer paid in pieces: each piece on its own line. Nothing for a single payment. */
export function PaymentRowsList({ payments }: { payments?: PaymentRow[] | null }) {
  if (!payments || payments.length < 2) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-sm text-gray-600" aria-label="Payments">
      {payments.map((p, i) => (
        <li key={`${p.reference}-${i}`}>
          {inr(p.amount)} on {formatDateIST(p.paidOn)} · UTR <span className="font-mono break-all text-gray-900">{p.reference}</span>
        </li>
      ))}
    </ul>
  );
}
