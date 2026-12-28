/**
 * Courier partners — the pure parts of RV web's components/payments/couriers.ts,
 * CourierPartners.tsx and SupplierForm (as used for couriers). Tested in
 * tests/couriers.test.ts. The server checks everything again; every rupee
 * figure on screen is the server's (`totals`), never added up here.
 */
import type { SupplierPayInput } from '../api/supply';
import { bankCodeProblem, cleanCode, type BankCodeKind } from './supply';

export type CourierMethod = 'bank' | 'upi' | 'qr' | 'none';
export type CourierPayInput = Omit<SupplierPayInput, 'method'> & { method: CourierMethod };
export type CourierInput = {
  name: string; contactPerson: string; phone: string; email: string; gstin: string; address: string; notes: string;
  payment: CourierPayInput;
  /** Why the change — sent on every edit (RV web asks for it; the server needs it from accounts). */
  reason?: string;
};

/** Rupees per partner, worked out by the server. `outstanding` = waiting + approved + on hold. */
export type CourierTotals = { waiting: number; approved: number; onHold: number; outstanding: number; paid: number; pendingCount: number;
  /** Already paid by the team, waiting for accounts to check: not in `outstanding`. Absent from an older server. */
  checking?: number };

export type CourierPartner = {
  id: string; name: string; contactPerson: string; phone: string; email: string; gstin: string; address: string; notes: string;
  payment: CourierPayInput & { accountMasked: string; hasQr: boolean; qrUpdatedAt: string | null };
  active: boolean;
  bankChangedAt: string | null;
  bankChangedBy: string;
  updatedAt: string;
  can: { edit: boolean; recordPayment: boolean };
  totals?: CourierTotals;
};

export const COURIER_TABS = [
  { value: 'incomplete', label: 'Details missing' },
  { value: 'pending', label: 'Pending' },
  { value: 'waiting', label: 'Waiting for accounts' },
  { value: 'approved', label: 'Approved — to pay' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'paid', label: 'Paid' },
  { value: 'closed', label: 'Declined / cancelled' },
  { value: 'all', label: 'All' },
] as const;
export type CourierTab = (typeof COURIER_TABS)[number]['value'];
export type CourierStatusFilter = 'active' | 'inactive' | 'all';

/** Where the money goes, for the list and the record form (RV web's courierPayLine). */
export function courierPayLine(p: Pick<CourierPartner, 'payment'>): string {
  const pay = p.payment;
  if (pay.method === 'none') return '';
  if (pay.method === 'qr') return pay.hasQr ? 'QR code (scan to pay)' : 'QR code — picture not uploaded yet';
  if (pay.method === 'upi') return `UPI · ${pay.upiId}`;
  return `${pay.bankName || 'Bank'} · ${pay.accountName} · A/c ${pay.accountNumber || pay.accountMasked} · ${pay.ifsc || pay.swift}`;
}

/** The pay line when a payment can be moved to this partner; '' when nothing usable is saved (a QR with no picture). */
export const movePayLine = (p: Pick<CourierPartner, 'payment'>): string => (p.payment.method === 'qr' && !p.payment.hasQr ? '' : courierPayLine(p));

// ── record a payment ─────────────────────────────────────────────────────────

/** What RV web's RecordCourierPayment refuses before sending; '' = fine. */
export function courierPaymentProblem(amount: string, details: string): string {
  const n = Number(amount.trim());
  if (!amount.trim() || !Number.isFinite(n) || n <= 0) return 'Enter the amount owed, in rupees.';
  if (Math.round(n * 100) !== n * 100) return 'Rupees with at most two decimals (paise).';
  if (details.trim().length < 3) return 'Say what it is for (e.g. pickups 1–7 December).';
  return '';
}

/** The text fields of POST /courier-partners/:id/payments (the bills go as `bill` files). */
export function courierPaymentFields(amount: string, details: string, clientId: string): [string, string][] {
  return [['amount', String(Number(amount.trim()))], ['description', details.trim()], ['clientId', clientId]];
}

// ── add / edit a partner ─────────────────────────────────────────────────────

export const EMPTY_COURIER: CourierInput = {
  name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'bank', upiId: '', accountName: '', accountNumber: '', ifsc: '', swift: '', bankName: '' },
};

export function courierToInput(p: CourierPartner): CourierInput {
  return {
    name: p.name, contactPerson: p.contactPerson, phone: p.phone, email: p.email, gstin: p.gstin, address: p.address, notes: p.notes,
    payment: {
      method: p.payment.method, upiId: p.payment.upiId, accountName: p.payment.accountName, accountNumber: p.payment.accountNumber,
      ifsc: p.payment.ifsc, swift: p.payment.swift || '', bankName: p.payment.bankName,
    },
  };
}

/** Accounts edits without seeing the full number: an empty box keeps the saved one (the server agrees). */
export const hiddenAccount = (p: CourierPartner | null | undefined): boolean =>
  !!p && !p.payment.accountNumber && !!p.payment.accountMasked;

const codePayload = (kind: BankCodeKind, v: CourierInput) =>
  (kind === 'swift' ? { ifsc: '', swift: cleanCode(v.payment.swift) } : { ifsc: cleanCode(v.payment.ifsc), swift: '' });

/** Is this edit changing WHERE the partner is paid? A new QR picture counts. Adding the first details to "add later" does not. */
export function courierBankEdited(before: CourierPartner | null | undefined, v: CourierInput, kind: BankCodeKind, newQr: boolean): boolean {
  if (!before || before.payment.method === 'none') return false;
  const code = codePayload(kind, v);
  return v.payment.method !== before.payment.method
    || v.payment.upiId !== before.payment.upiId
    || (v.payment.method === 'qr' && newQr && before.payment.hasQr)
    || v.payment.accountNumber !== before.payment.accountNumber
    || (v.payment.method === 'bank' && (code.ifsc !== before.payment.ifsc || code.swift !== (before.payment.swift || '')));
}

/** What the form refuses before sending; '' = fine. */
export function courierProblem(
  v: CourierInput, kind: BankCodeKind,
  o: { editing: CourierPartner | null; hasNewQr: boolean },
): string {
  if (v.name.trim().length < 2) return 'Enter the courier partner’s name.';
  if (v.payment.method === 'bank') {
    if (!v.payment.accountName.trim()) return 'Enter the account holder’s name.';
    if (!v.payment.accountNumber.replace(/\s+/g, '') && !hiddenAccount(o.editing)) return 'Enter the account number.';
    const code = kind === 'swift' ? v.payment.swift : v.payment.ifsc;
    if (!cleanCode(code)) return kind === 'swift' ? 'Enter the SWIFT code.' : 'Enter the IFSC.';
    const bad = bankCodeProblem(kind, code);
    if (bad) return bad;
  }
  if (v.payment.method === 'qr' && !o.hasNewQr && !o.editing?.payment.hasQr) return 'Choose the picture of their QR code.';
  if (o.editing && (v.reason ?? '').trim().length < 3) return 'Say why you are changing it (e.g. phone number changed — confirmed with them).';
  return '';
}

/** The body RV web's SupplierForm sends for a courier partner. */
export function courierBody(v: CourierInput, kind: BankCodeKind, editing: boolean): CourierInput {
  const bank = v.payment.method === 'bank';
  const { reason, ...rest } = v;
  return {
    ...rest,
    ...(editing ? { reason: (reason ?? '').trim() } : {}),
    gstin: v.gstin.trim().toUpperCase(),
    payment: { ...v.payment, accountNumber: v.payment.accountNumber.replace(/\s+/g, ''), ...(bank ? codePayload(kind, v) : { ifsc: '', swift: '' }) },
  };
}
