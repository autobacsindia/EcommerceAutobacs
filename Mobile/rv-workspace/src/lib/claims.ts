/**
 * Reimbursement ("fuel / travel") claims — the same rules RV web applies before
 * it sends (components/payments/ReimbursementFields.tsx, api.ts). The amount of
 * a Fuel claim is NEVER sent: the server works it out as km × its own rate and
 * ignores anything the phone says. `fuelPreview` is a preview only.
 * Tested in tests/claims.test.ts.
 */
import type { ReimbursementOptions, ReimbursementType } from '../api/teams';

export type ClaimDraft = { type: ReimbursementType; on: string; km: string; from: string; to: string };

export const emptyClaim = (today: string): ClaimDraft => ({ type: 'fuel', on: today, km: '', from: '', to: '' });

/** What the server needs: never an amount for Fuel. */
export const claimPayload = (c: ClaimDraft) => ({
  type: c.type,
  on: c.on,
  ...(c.type === 'fuel' ? { km: c.km.trim() } : {}),
  from: c.from.trim(),
  to: c.to.trim(),
});

/** Checks the server also makes, so the common mistakes are caught before sending. '' when fine. */
export function claimProblem(
  c: ClaimDraft, o: Pick<ReimbursementOptions, 'maxKm' | 'billRequiredAbove'>,
  { amount, details, bills, today }: { amount: number; details: string; bills: number; today: string },
): string {
  if (!c.on) return 'Pick the date of the expense.';
  if (c.on > today) return 'The date of the expense cannot be in the future.';
  if (c.type === 'fuel') {
    const km = Number(c.km);
    if (!c.km.trim() || !Number.isFinite(km) || km <= 0) return 'Enter the kilometres driven (more than 0).';
    if (km > o.maxKm) return `That is more than ${o.maxKm.toLocaleString('en-IN')} km for one claim — check it, or split it into separate trips.`;
    return '';
  }
  if (!(amount >= 1)) return 'Enter the amount in ₹ (at least ₹1).';
  if (c.type === 'other' && details.trim().length < 3) return 'Add details — say what this “Others” reimbursement was for.';
  if (amount > o.billRequiredAbove && bills === 0) return `Attach the bill — claims above ₹${o.billRequiredAbove} need one.`;
  return '';
}

/**
 * What a fuel claim comes to, for the PREVIEW only. In paise, as the server
 * does, so the preview never disagrees by a paisa.
 */
export const fuelPreview = (km: number, ratePerKm: number) =>
  (Number.isFinite(km) && km > 0 ? Math.round(km * Math.round(ratePerKm * 100)) / 100 : 0);

/** 42.5 → "42.5" */
export const kmText = (km: number | null | undefined) => Number(km || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
