/**
 * The admin's screenshot check before "Mark as paid", the same rules as RV web
 * (Front-end/web components/payments/PayProofCheck.tsx) and the server
 * (services/payProofCheckService.js), which decides again on save with its own
 * amount and the signed read. Nothing here can be used to get round it.
 *
 *   read, same amount      matches, can be recorded
 *   read, other amount     refused; no typed reason can override it
 *   unreadable / reader off / no screenshot / foreign bill
 *                          a typed reason (accounts see it)
 */
export const AMOUNT_MISMATCH = 'Payment amount does not match. Please check the screenshot and payment details.';
export const MIN_PROOF_REASON = 5;
export const MAX_PROOF_REASON = 300;

export type SlipFields = {
  reference: string;
  amount: number | null;
  /** ISO instant printed on the slip, '' if there is no date on it. */
  transactionAt: string;
  payeeName?: string;
  appOrBank?: string;
};
export type SlipWarning = { code: string; message: string };
/** POST /slip-reader/read. A failed read is signed too: it proves the screenshot was tried. */
export type SlipReadResult =
  | { status: 'read'; fields: SlipFields; warnings: SlipWarning[]; token: string }
  | { status: 'unreadable' | 'failed'; message: string; token?: string }
  | { status: 'off' };

export type SlipState = 'idle' | 'reading' | SlipReadResult['status'];

export type PayProofState =
  | { kind: 'reading' }
  | { kind: 'matched'; amount: number }
  | { kind: 'mismatch'; amount: number }
  | { kind: 'reason'; why: string };

const paise = (n: number) => Math.round(n * 100);

export function payProofState(o: { state: SlipState; amount: number | null; hasFiles: boolean; expectedAmount: number; foreign: boolean }): PayProofState {
  if (o.hasFiles && o.state === 'reading') return { kind: 'reading' };
  if (o.hasFiles && o.amount != null && !o.foreign) {
    return paise(o.amount) === paise(o.expectedAmount) ? { kind: 'matched', amount: o.amount } : { kind: 'mismatch', amount: o.amount };
  }
  if (o.foreign) return { kind: 'reason', why: 'This is a foreign-currency bill, so the screenshot is checked by hand.' };
  if (!o.hasFiles) return { kind: 'reason', why: 'No payment screenshot attached (e.g. cash).' };
  return { kind: 'reason', why: 'The amount on the screenshot could not be read.' };
}

/** Why the payment cannot be recorded yet because of its screenshot ('' = it can). */
export function payProofProblem(s: PayProofState, reason: string): string {
  if (s.kind === 'reading') return 'Wait a moment: the screenshot is still being read.';
  if (s.kind === 'mismatch') return AMOUNT_MISMATCH;
  if (s.kind === 'reason' && reason.trim().length < MIN_PROOF_REASON) return 'Type why you are sure this payment is right. Accounts will see it.';
  return '';
}

/** The two extra form fields POST /payment-requests/:id/pay takes for the check. */
export function proofFields(s: PayProofState, token: string, reason: string): [string, string][] {
  const out: [string, string][] = [];
  if (token) out.push(['slipRead', token]);
  if (s.kind === 'reason' && reason.trim()) out.push(['proofReason', reason.trim()]);
  return out;
}
