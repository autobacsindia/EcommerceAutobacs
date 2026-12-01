/**
 * Business (B2B) vs personal (B2C) customer accounts — owner, 2026-11-30.
 * Mirrors Back-end/server/services/customerTypeService.js. Display + form shapes
 * only: the server decides the type and validates every field (GSTIN check digit
 * included), and it alone decides whether offers apply.
 */
import { BUYER_TYPES, checkGstin, normalizeGstin } from '@/lib/legal/buyerTypes';

/** Same values as an order's buyer type: 'enterprise' = business (B2B). */
export type AccountType = 'individual' | 'enterprise';
/** The words the sign-up / profile forms send. */
export type AccountChoice = 'business' | 'personal';

export interface BusinessDetails {
  legalName: string;
  tradeName?: string | null;
  gstin: string;
  stateCode?: string | null;
  billingAddress?: Record<string, string> | null;
}

/** What the sign-up and "my account type" calls send. */
export interface SignupAccountType {
  accountType: AccountChoice;
  business?: { legalName: string; tradeName?: string; gstin: string };
}

export interface BusinessForm { legalName: string; tradeName: string; gstin: string }
export const EMPTY_BUSINESS_FORM: BusinessForm = { legalName: '', tradeName: '', gstin: '' };

export const isBusiness = (t: AccountType | null | undefined) => t === BUYER_TYPES.ENTERPRISE;
export const accountTypeLabel = (t: AccountType | null | undefined) =>
  (isBusiness(t) ? 'Business (B2B)' : 'Personal (B2C)');

/** Per-field problems with the business form, or {} when it can be sent. */
export function businessFormErrors(f: BusinessForm): Partial<Record<keyof BusinessForm, string>> {
  const errors: Partial<Record<keyof BusinessForm, string>> = {};
  if (!f.legalName.trim()) errors.legalName = 'Enter your company name (as registered for GST)';
  if (!f.gstin.trim()) errors.gstin = 'Enter your 15-character GSTIN';
  else {
    const g = checkGstin(f.gstin);
    if (!g.valid) errors.gstin = g.message || 'That GSTIN is not valid';
  }
  return errors;
}

export function toAccountTypePayload(choice: AccountChoice, f: BusinessForm): SignupAccountType {
  if (choice === 'personal') return { accountType: 'personal' };
  return {
    accountType: 'business',
    business: {
      legalName: f.legalName.trim(),
      ...(f.tradeName.trim() && { tradeName: f.tradeName.trim() }),
      gstin: normalizeGstin(f.gstin),
    },
  };
}
