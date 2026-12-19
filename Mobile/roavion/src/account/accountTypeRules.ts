/**
 * Business (B2B) vs personal (B2C) accounts — the app twin of the website's
 * Front-end/web/src/lib/accountType.ts + lib/legal/buyerTypes.ts.
 *
 * Display and form checks only. The server (services/customerTypeService.js)
 * decides the type and validates every field again (GSTIN check digit included);
 * these checks exist so the customer hears about a typo before the round trip,
 * with the SAME words the server would use.
 *
 * Owner rules mirrored here: personal → business is the customer's own choice;
 * business → personal only through our accounts team (the server refuses it, so
 * the app never offers it).
 */

/** Same values as an order's buyer type: 'enterprise' = business. */
export type AccountType = 'individual' | 'enterprise';
/** The words the profile call sends. */
export type AccountChoice = 'business' | 'personal';

export interface BusinessDetails {
  legalName: string;
  tradeName: string | null;
  gstin: string;
  stateCode: string | null;
}

export interface BusinessForm {
  legalName: string;
  tradeName: string;
  gstin: string;
}

export const EMPTY_BUSINESS_FORM: BusinessForm = { legalName: '', tradeName: '', gstin: '' };
export const COMPANY_NAME_MAX = 200;

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** GST state codes (same table as the website and Back-end/server/config/gstStates.js). */
export const GST_STATE_BY_CODE: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan',
  '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '25': 'Dadra and Nagar Haveli and Daman and Diu', '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra', '28': 'Andhra Pradesh', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
};

/** Upper-case and drop the spacing people paste in from an invoice. */
export const normalizeGstin = (value: string): string => String(value ?? '').replace(/[\s-]/g, '').toUpperCase();

/** Mod-36 check digit over the first 14 characters. */
export function gstinCheckDigit(first14: string): string | null {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = ALPHABET.indexOf(first14[i]);
    if (value === -1) return null;
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return ALPHABET[(36 - (sum % 36)) % 36];
}

/** Why a GSTIN is wrong ('' when it is fine). Same sentences as the website. */
export function gstinProblem(raw: string): string {
  const gstin = normalizeGstin(raw);
  if (!gstin) return 'Enter your 15-character GSTIN.';
  if (gstin.length !== 15) return `A GSTIN is 15 characters; this one is ${gstin.length}.`;
  if (!GSTIN_PATTERN.test(gstin)) return 'That is not a valid GSTIN format, e.g. 27AAPFU0939F1ZV.';
  const code = gstin.slice(0, 2);
  if (!GST_STATE_BY_CODE[code]) return `"${code}" is not a GST state code.`;
  if (gstinCheckDigit(gstin.slice(0, 14)) !== gstin[14]) {
    return 'That GSTIN failed its check-digit test — please re-check it for a typo.';
  }
  return '';
}

/** Per-field problems with the business form; {} when it can be sent. */
export function businessFormErrors(f: BusinessForm): Partial<Record<keyof BusinessForm, string>> {
  const errors: Partial<Record<keyof BusinessForm, string>> = {};
  const legal = f.legalName.trim();
  if (!legal) errors.legalName = 'Enter your company name (as registered for GST).';
  else if (legal.length > COMPANY_NAME_MAX) errors.legalName = `Company name must be ${COMPANY_NAME_MAX} characters or fewer.`;
  if (f.tradeName.trim().length > COMPANY_NAME_MAX) errors.tradeName = `Trade name must be ${COMPANY_NAME_MAX} characters or fewer.`;
  const gst = gstinProblem(f.gstin);
  if (gst) errors.gstin = gst;
  return errors;
}

/** Body for PUT /profile/account-type. */
export function toAccountTypePayload(choice: AccountChoice, f: BusinessForm = EMPTY_BUSINESS_FORM): Record<string, unknown> {
  if (choice === 'personal') return { accountType: 'personal' };
  const tradeName = f.tradeName.trim();
  return {
    accountType: 'business',
    business: { legalName: f.legalName.trim(), ...(tradeName ? { tradeName } : {}), gstin: normalizeGstin(f.gstin) },
  };
}

export const isBusiness = (t: AccountType | null | undefined): boolean => t === 'enterprise';

type Raw = { accountType?: unknown; accountTypePending?: unknown; business?: unknown } | null | undefined;

/**
 * Read the account-type fields of /auth/me or the account-type answer.
 * Missing fields stay missing (a login answer does not carry them): the app then
 * shows nothing about the type rather than guessing "personal".
 */
export function readAccountType(raw: Raw): { accountType?: AccountType; accountTypePending?: boolean; business?: BusinessDetails | null } {
  if (!raw || (raw.accountType === undefined && raw.accountTypePending === undefined)) return {};
  const b = raw.business && typeof raw.business === 'object' ? (raw.business as Record<string, unknown>) : null;
  return {
    accountType: raw.accountType === 'enterprise' ? 'enterprise' : 'individual',
    accountTypePending: raw.accountTypePending === true,
    business: b && typeof b.gstin === 'string' && b.gstin
      ? {
          legalName: typeof b.legalName === 'string' ? b.legalName : '',
          tradeName: typeof b.tradeName === 'string' && b.tradeName ? b.tradeName : null,
          gstin: b.gstin,
          stateCode: typeof b.stateCode === 'string' ? b.stateCode : null,
        }
      : null,
  };
}

/** The form, pre-filled from the saved company details. */
export const businessFormFrom = (b: BusinessDetails | null | undefined): BusinessForm => ({
  legalName: b?.legalName ?? '',
  tradeName: b?.tradeName ?? '',
  gstin: b?.gstin ?? '',
});
