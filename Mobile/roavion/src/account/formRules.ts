/**
 * Form checks for the account area's "talk to us" forms — the contact form
 * (support ticket), the consultation request and the affiliate application.
 *
 * Each mirrors the website form AND the server's own validation, so the app
 * never says "looks fine" to something the server then refuses. The server
 * still checks everything again; these are for instant feedback only.
 */

export type Problems<K extends string> = Partial<Record<K, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const emailProblem = (v: string): string =>
  EMAIL.test(v.trim()) ? '' : 'Enter a valid email address (e.g. you@example.com).';

/** Indian mobile: 10 digits starting 6–9, with or without +91 / spaces. */
export function indianMobile(v: string): string | null {
  const digits = v.replace(/[\s\-().+]/g, '');
  const bare = digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(bare) ? bare : null;
}
export const mobileProblem = (v: string): string =>
  indianMobile(v) ? '' : 'Enter a valid 10-digit Indian mobile number (starts with 6–9).';

// ── contact form → POST /support/tickets ─────────────────────────────────────

export const MESSAGE_MAX = 5000;
export const SUBJECT_MAX = 150;

export interface ContactForm {
  subject: string;
  message: string;
  /** Asked only when signed out; signed in, the server uses the account's. */
  name?: string;
  email?: string;
}

export function contactProblems(f: ContactForm, signedIn: boolean): Problems<keyof ContactForm> {
  const p: Problems<keyof ContactForm> = {};
  if (!signedIn) {
    if (!(f.name ?? '').trim()) p.name = 'Please enter your name.';
    const em = emailProblem(f.email ?? '');
    if (em) p.email = em;
  }
  if (f.subject.trim().length > SUBJECT_MAX) p.subject = `Please keep the subject under ${SUBJECT_MAX} characters.`;
  const m = f.message.trim();
  if (!m) p.message = 'Please write your message.';
  else if (m.length > MESSAGE_MAX) p.message = `Please keep your message under ${MESSAGE_MAX} characters.`;
  return p;
}

/**
 * Body for POST /support/tickets. Signed in, the server takes the name and email
 * from the account (the screen does not send them); the subject falls back to the
 * website's "Website enquiry" on the server when empty.
 */
export function contactBody(f: ContactForm, orderId?: string | null): Record<string, unknown> {
  const subject = f.subject.trim();
  const name = (f.name ?? '').trim();
  const email = (f.email ?? '').trim();
  return {
    message: f.message.trim(),
    ...(subject ? { subject } : {}),
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
    ...(orderId ? { orderId } : {}),
  };
}

/** A reply on an existing ticket. */
export function replyProblem(message: string): string {
  const m = message.trim();
  if (!m) return 'Please write your reply.';
  if (m.length > MESSAGE_MAX) return `Please keep your reply under ${MESSAGE_MAX} characters.`;
  return '';
}

// ── consultation → POST /consultation ────────────────────────────────────────

export interface ConsultationForm {
  name: string;
  whatsapp: string;
  email: string;
  city: string;
  makeModel: string;
  notes: string;
}

export function consultationProblems(f: ConsultationForm): Problems<keyof ConsultationForm> {
  const p: Problems<keyof ConsultationForm> = {};
  if (f.name.trim().length < 2) p.name = 'Please enter your name.';
  const wa = mobileProblem(f.whatsapp);
  if (wa) p.whatsapp = wa;
  const em = emailProblem(f.email);
  if (em) p.email = em;
  if (!f.city.trim()) p.city = 'Please enter your city.';
  if (!f.makeModel.trim()) p.makeModel = 'Please enter your car make and model.';
  if (f.notes.trim().length > 2000) p.notes = 'Please keep this under 2000 characters.';
  return p;
}

/** Same body as the website's short form, which records the mode honestly as "To be discussed". */
export function consultationBody(f: ConsultationForm): Record<string, unknown> {
  return {
    name: f.name.trim(),
    whatsapp: f.whatsapp.trim(),
    email: f.email.trim(),
    city: f.city.trim(),
    makeModel: f.makeModel.trim(),
    notes: f.notes.trim(),
    mode: 'To be discussed',
  };
}

// ── affiliate application → POST /affiliates/apply ──────────────────────────

export interface AffiliateForm {
  name: string;
  email: string;
  phone: string;
  website: string;
  pitch: string;
  panNumber: string;
  gstin: string;
  accountHolderName: string;
  accountNumber: string;
  ifsc: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
  acceptTerms: boolean;
}

export const EMPTY_AFFILIATE_FORM: AffiliateForm = {
  name: '', email: '', phone: '', website: '', pitch: '', panNumber: '', gstin: '', accountHolderName: '',
  accountNumber: '', ifsc: '', line1: '', line2: '', city: '', state: '', postalCode: '', acceptTerms: false,
};

const up = (v: string) => v.trim().toUpperCase();
const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Same limits and sentences as Back-end/server/validators/affiliate.validator.js. */
export function affiliateProblems(f: AffiliateForm, states: readonly string[]): Problems<keyof AffiliateForm> {
  const p: Problems<keyof AffiliateForm> = {};
  const need = (k: keyof AffiliateForm, msg: string) => {
    if (!String(f[k]).trim()) p[k] = msg;
  };
  need('name', 'Name is required');
  if (f.name.trim().length > 120) p.name = 'Name too long';
  if (!f.email.trim()) p.email = 'Email is required';
  else if (!EMAIL.test(f.email.trim()) || f.email.trim().length > 200) p.email = 'A valid email is required';
  if (!f.phone.trim()) p.phone = 'Phone is required';
  else if (!/^(\+?91[\s-]?)?[6-9]\d{9}$/.test(f.phone.trim())) p.phone = 'Enter a valid 10-digit Indian mobile number';
  if (!f.website.trim()) p.website = 'A channel or social link is required';
  else if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(f.website.trim())) p.website = 'Include the full link, starting with https://';
  else if (f.website.trim().length > 500) p.website = 'Link too long';
  if (f.pitch.trim().length > 2000) p.pitch = 'Please keep this under 2000 characters';
  if (!f.panNumber.trim()) p.panNumber = 'PAN is required';
  else if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(up(f.panNumber))) p.panNumber = 'Enter a valid 10-character PAN';
  if (f.gstin.trim() && !GSTIN_SHAPE.test(up(f.gstin))) p.gstin = 'Enter a valid 15-character GSTIN';
  need('accountHolderName', 'Account holder name is required');
  if (f.accountHolderName.trim().length > 120) p.accountHolderName = 'Account holder name too long';
  if (!f.accountNumber.trim()) p.accountNumber = 'Bank account number is required';
  else if (!/^\d{6,20}$/.test(f.accountNumber.trim())) p.accountNumber = 'Account number must be 6–20 digits';
  if (!f.ifsc.trim()) p.ifsc = 'IFSC is required';
  else if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(up(f.ifsc))) p.ifsc = 'Enter a valid 11-character IFSC';
  need('line1', 'Address is required');
  if (f.line1.trim().length > 200) p.line1 = 'Address too long';
  if (f.line2.trim().length > 200) p.line2 = 'Address too long';
  need('city', 'City is required');
  if (!f.state.trim()) p.state = 'State is required';
  else if (!states.includes(f.state.trim())) p.state = 'Select your state from the list';
  if (!f.postalCode.trim()) p.postalCode = 'PIN code is required';
  else if (!/^[1-9]\d{5}$/.test(f.postalCode.trim())) p.postalCode = 'Enter a valid 6-digit PIN code';
  if (!f.acceptTerms) p.acceptTerms = 'You must accept the Affiliate Programme Terms to apply';
  return p;
}

export function affiliateBody(f: AffiliateForm): Record<string, unknown> {
  return {
    name: f.name.trim(),
    email: f.email.trim(),
    phone: f.phone.trim(),
    website: f.website.trim(),
    ...(f.pitch.trim() ? { pitch: f.pitch.trim() } : {}),
    panNumber: up(f.panNumber),
    ...(f.gstin.trim() ? { gstin: up(f.gstin) } : {}),
    accountHolderName: f.accountHolderName.trim(),
    accountNumber: f.accountNumber.trim(),
    ifsc: up(f.ifsc),
    address: {
      line1: f.line1.trim(),
      ...(f.line2.trim() ? { line2: f.line2.trim() } : {}),
      city: f.city.trim(),
      state: f.state.trim(),
      postalCode: f.postalCode.trim(),
    },
    acceptTerms: true,
  };
}

/** Unique state names for the picker, in a stable alphabetical order. */
export function stateNames(byCode: Record<string, string>): string[] {
  return [...new Set(Object.values(byCode))].sort((a, b) => a.localeCompare(b));
}
