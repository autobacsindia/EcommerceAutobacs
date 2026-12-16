/**
 * Partnership applications (/partnership) — the client copy of the rules.
 *
 * The SERVER is the authority (Back-end/server/config/partnership.js +
 * services/partnerApplicationService.js). These mirror it so the form can say
 * what's wrong before a round trip; a mismatch only means the server's 400
 * message shows instead of this one.
 *
 * Not the Partner app (/partner — supplier self-service). This is a B2B sales
 * lead: it lands on the GTM leads sheet.
 */

export const PARTNER_BUSINESS_TYPES = [
  { value: 'garage', label: 'Garage' },
  { value: 'workshop', label: 'Workshop' },
  { value: 'dealer', label: 'Dealer' },
  { value: 'retailer', label: 'Retailer' },
  { value: 'other', label: 'Other' },
] as const;

export type PartnerBusinessType = (typeof PARTNER_BUSINESS_TYPES)[number]['value'];

export const PARTNER_LIMITS = {
  businessName: 120,
  contactName: 80,
  city: 60,
  interests: 300,
  message: 1000,
  maxYears: 100,
} as const;

export interface PartnerFormState {
  businessName: string;
  businessType: PartnerBusinessType | '';
  contactName: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  gstin: string;
  yearsInBusiness: string;
  interests: string;
  message: string;
  /** Honeypot. Hidden from people; bots fill it. Never shown, never validated here. */
  website: string;
}

export const EMPTY_PARTNER_FORM: PartnerFormState = {
  businessName: '', businessType: '', contactName: '', phone: '', email: '',
  city: '', state: '', gstin: '', yearsInBusiness: '', interests: '', message: '', website: '',
};

export type PartnerFormErrors = Partial<Record<keyof PartnerFormState, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** 10-digit Indian mobile, allowing +91 / 0 prefixes and spaces. */
export function isIndianMobile(raw: string): boolean {
  const d = raw.replace(/\D/g, '');
  const national =
    d.length === 10 ? d : d.length === 11 && d.startsWith('0') ? d.slice(1) : d.length === 12 && d.startsWith('91') ? d.slice(2) : '';
  return /^[6-9]\d{9}$/.test(national);
}

/** Field → message for everything the visitor must fix. Empty object = OK to send. */
export function validatePartnerForm(f: PartnerFormState): PartnerFormErrors {
  const e: PartnerFormErrors = {};
  const L = PARTNER_LIMITS;
  const t = (s: string) => s.trim();

  if (t(f.businessName).length < 2) e.businessName = 'Please enter your business name.';
  else if (t(f.businessName).length > L.businessName) e.businessName = `Keep it under ${L.businessName} characters.`;
  if (!f.businessType) e.businessType = 'Please choose your business type.';
  if (t(f.contactName).length < 2) e.contactName = 'Please enter the contact person’s name.';
  else if (t(f.contactName).length > L.contactName) e.contactName = `Keep it under ${L.contactName} characters.`;
  if (!isIndianMobile(f.phone)) e.phone = 'Please enter a valid 10-digit Indian mobile number.';
  if (!EMAIL_RE.test(t(f.email))) e.email = 'Please enter a valid email address.';
  if (t(f.city).length < 2) e.city = 'Please enter your city.';
  else if (t(f.city).length > L.city) e.city = `Keep it under ${L.city} characters.`;
  if (!f.state) e.state = 'Please choose your state.';
  const gst = f.gstin.replace(/[\s-]/g, '').toUpperCase();
  if (gst && !GSTIN_RE.test(gst)) e.gstin = 'That doesn’t look like a GSTIN (15 characters, e.g. 32AAAAA0000A1Z5). Leave it blank if you don’t have one.';
  const years = t(f.yearsInBusiness);
  if (!/^\d{1,3}$/.test(years) || Number(years) > L.maxYears) e.yearsInBusiness = 'Enter a whole number (0 if you are just starting).';
  if (t(f.interests).length < 2) e.interests = 'Tell us which brands or categories interest you.';
  else if (t(f.interests).length > L.interests) e.interests = `Keep it under ${L.interests} characters.`;
  if (t(f.message).length > L.message) e.message = `Keep it under ${L.message} characters.`;
  return e;
}

/** One id per filled form: the server answers a repeat of it as "already received". */
export function newSubmissionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
