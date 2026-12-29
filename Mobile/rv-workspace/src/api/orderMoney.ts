/**
 * Money actions on one order, the panel's own routes (RV web's order pages). The
 * server works out every amount and decides who may do what; these functions only
 * build the same paths and bodies the web sends.
 */
import type { Http } from './http';
import type { WorkOrder } from './types';
import { OFFLINE_REFUND_METHODS, type OfflineRefundMethod } from '../lib/money';
import { isRealDate, istDate } from '../lib/dates';

const e = encodeURIComponent;

export const orderMoneyPaths = {
  checkRazorpay: (orderId: string) => `/orders/${e(orderId)}/refunds/check-razorpay`,
  customerBank: (orderId: string) => `/staff/customer-bank/order/${e(orderId)}`,
  customerBankFull: (orderId: string) => `/staff/customer-bank/order/${e(orderId)}?reveal=1`,
  markRefunded: (orderId: string, cancellationId: string) => `/staff/work/orders/${e(orderId)}/refunds/${e(cancellationId)}/mark-refunded`,
  markNotRefunded: (orderId: string, cancellationId: string) => `/staff/work/orders/${e(orderId)}/refunds/${e(cancellationId)}/mark-not-refunded`,
};

// ── Check Razorpay ───────────────────────────────────────────────────────────

/** Asks Razorpay what it already refunded and records what is missing here. Never sends money. */
export type RazorpayCheck = { message?: string; recorded?: unknown[]; settled?: unknown[]; unmatched?: unknown[] };

export function razorpayCheckText(r: RazorpayCheck): { text: string; tone: 'ok' | 'bad'; changed: boolean } {
  const changed = (r.recorded?.length ?? 0) + (r.settled?.length ?? 0) > 0;
  if (changed) return { text: r.message || 'Recorded the refund found on Razorpay.', tone: 'ok', changed };
  if (r.unmatched?.length) return { text: r.message || 'Razorpay shows a refund that does not match.', tone: 'bad', changed };
  return { text: r.message || 'Everything already matches Razorpay.', tone: 'ok', changed };
}

// ── the customer's bank account (for refunds and NEFT) ───────────────────────

export type CustomerBank = {
  account: {
    accountName: string;
    /** Masked. The full number comes only from `customerBankNumber`, and is never kept. */
    accountNumber: string;
    last4: string; ifsc: string; bankName: string; savedBy: string; updatedAt: string;
  } | null;
  canReveal: boolean;
  canSave: boolean;
  /** Accounts are saved under the customer's mobile; without one nothing can be saved. */
  hasMobile: boolean;
};
export type BankForm = { accountName: string; accountNumber: string; confirmAccountNumber: string; ifsc: string; bankName: string };
export const EMPTY_BANK: BankForm = { accountName: '', accountNumber: '', confirmAccountNumber: '', ifsc: '', bankName: '' };

const digits = (s: string) => s.replace(/[\s-]/g, '');

export function bankFormProblem(f: BankForm): string {
  const number = digits(f.accountNumber);
  if (f.accountName.trim().length < 2) return 'Enter the account holder’s name.';
  if (!/^\d{6,18}$/.test(number)) return 'Enter the account number (6 to 18 digits).';
  if (digits(f.confirmAccountNumber) !== number) return 'The two account numbers do not match.';
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(f.ifsc.trim().toUpperCase())) return 'Enter a valid IFSC code (e.g. HDFC0001234).';
  return '';
}

export const bankFormBody = (f: BankForm): BankForm => ({
  accountName: f.accountName.trim(),
  accountNumber: digits(f.accountNumber),
  confirmAccountNumber: digits(f.confirmAccountNumber),
  ifsc: f.ifsc.trim().toUpperCase(),
  bankName: f.bankName.trim(),
});

const bankView = (r: CustomerBank): CustomerBank => ({ account: r.account, canReveal: r.canReveal, canSave: r.canSave, hasMobile: r.hasMobile });

// ── a refund that went back outside Razorpay ─────────────────────────────────

export type PaidOutside = { offlineMethod: OfflineRefundMethod | ''; reference: string; paidAt: string };
export const newPaidOutside = (): PaidOutside => ({ offlineMethod: '', reference: '', paidAt: istDate() });

export function paidOutsideProblem(f: PaidOutside, today = istDate()): string {
  if (!f.offlineMethod) return 'Choose how it was paid back.';
  if (f.reference.trim().length < 3) return 'Enter the UTR, cheque or receipt number.';
  if (!isRealDate(f.paidAt) || f.paidAt > today) return 'Choose the day it was paid back.';
  return '';
}
/** `amount` is the refund the server says is owed; it accepts no other figure. */
export const paidOutsideBody = (f: PaidOutside, amount: number) => ({ offlineMethod: f.offlineMethod, reference: f.reference.trim(), paidAt: f.paidAt, amount });
export const methodLabel = (m: string) => OFFLINE_REFUND_METHODS.find((x) => x.value === m)?.label ?? m.replace(/_/g, ' ');

export interface OrderMoneyApi {
  /** Records a refund that has already gone back. Refused (409) when it is no longer owed. */
  markRefunded(orderId: string, cancellationId: string, f: PaidOutside, amount: number): Promise<WorkOrder>;
  markNotRefunded(orderId: string, cancellationId: string, reason: string): Promise<WorkOrder>;
  checkRazorpay(orderId: string): Promise<RazorpayCheck>;
  customerBank(orderId: string): Promise<CustomerBank>;
  /** The full account number. The server writes down who looked. Never cache it. */
  customerBankNumber(orderId: string): Promise<string>;
  saveCustomerBank(orderId: string, form: BankForm): Promise<CustomerBank>;
  removeCustomerBank(orderId: string): Promise<CustomerBank>;
}

export function createOrderMoneyApi({ http }: { http: Http; isWeb: boolean }): OrderMoneyApi {
  const p = orderMoneyPaths;
  return {
    markRefunded: async (id, cid, f, amount) => (await http.post<{ order: WorkOrder }>(p.markRefunded(id, cid), paidOutsideBody(f, amount))).order,
    markNotRefunded: async (id, cid, reason) => (await http.post<{ order: WorkOrder }>(p.markNotRefunded(id, cid), { reason: reason.trim() })).order,
    checkRazorpay: (id) => http.post<RazorpayCheck>(p.checkRazorpay(id), {}),
    customerBank: async (id) => bankView(await http.get<CustomerBank>(p.customerBank(id))),
    customerBankNumber: async (id) => (await http.get<CustomerBank>(p.customerBankFull(id))).account?.accountNumber ?? '',
    saveCustomerBank: async (id, form) => bankView(await http.put<CustomerBank>(p.customerBank(id), bankFormBody(form))),
    removeCustomerBank: async (id) => bankView(await http.del<CustomerBank>(p.customerBank(id))),
  };
}
