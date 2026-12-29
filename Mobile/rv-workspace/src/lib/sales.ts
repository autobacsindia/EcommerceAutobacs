/**
 * Pure rules for the sales screens (quotation form, customers, ratings) — the
 * same checks RV web runs before it calls the server (components/staff/sales:
 * NewSalesOrderForm, phone.ts, types.ts discountRuleProblem, offerGuard.ts;
 * lib/accountType.ts). They only save a round trip: the server re-checks and
 * re-prices everything, and it alone works out totals and discounts.
 *
 * Nothing here adds up money. A line carries the catalogue price the server
 * sent with the product (shown as "website price") and what the seller typed.
 */
import type { SalesProduct, SalesQuotation } from '../api/sales';
import { formatWhen } from './dates';
import { rupees } from './format';

// ── phone ────────────────────────────────────────────────────────────────────

/** "98765 43210", "+91 98765-43210" → the 10 digits the API stores. */
export function normalizeMobile(value: string): string {
  const digits = value.replace(/[\s\-().]/g, '');
  const m = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(digits);
  return m ? m[1] : value.trim();
}

/** '' when fine, otherwise what to tell the salesperson. */
export function mobileProblem(value: string): string {
  const v = value.trim();
  if (!v) return 'Enter the customer’s mobile number';
  const n = normalizeMobile(v);
  if (/^[6-9]\d{9}$/.test(n)) return '';
  const digits = v.replace(/\D/g, '');
  if (digits.length < 10) return 'Too short — a mobile number has 10 digits';
  if (/^[0-5]/.test(normalizeMobile(digits.slice(-10)))) return 'A mobile number starts with 6, 7, 8 or 9';
  return 'Enter a valid 10-digit Indian mobile number';
}

export function altMobileProblem(value: string, main: string): string {
  if (!value.trim()) return '';
  const problem = mobileProblem(value);
  if (problem) return problem;
  if (normalizeMobile(value) === normalizeMobile(main)) return 'Same as the main mobile — enter a different number or leave it empty';
  return '';
}

// ── quotation form ───────────────────────────────────────────────────────────

export type FormLine = {
  key: string;
  /** Not in the catalogue: named and priced by the seller. */
  custom: boolean;
  productId: string;
  variantId: string | null;
  name: string;
  /** The catalogue price the server sent when it was picked (0 for a custom item). Display only. */
  listPrice: number;
  quantity: number;
  /** What the seller typed; empty = the website price. */
  offer: string;
};

export type SaleType = '' | 'b2b' | 'b2c';
export type FormAddress = {
  houseNumber: string; addressLine1: string; landmark: string; addressLine2: string; city: string; state: string; postalCode: string;
};
export type QuotationForm = {
  saleType: SaleType;
  company: { legalName: string; gstin: string };
  billingSame: boolean;
  billing: { addressLine1: string; addressLine2: string; city: string; postalCode: string };
  customer: { name: string; email: string; phone: string; alternatePhone: string };
  whatsappOptIn: boolean;
  address: FormAddress;
  lines: FormLine[];
  notes: string;
  discountPercent: string;
  discountReason: string;
  /** Editing an accepted quotation whose bank / QR details were shared. */
  confirmNotPaid: boolean;
};

/** The most units on one line, as the server enforces it (salesQuotationService editInput). */
export const MAX_QTY = 100;
/** A Carkart buyer orders in bulk: only their quotation, and only the server's `partner` says it is one. */
export const MAX_BULK_QTY = 10_000;
export const maxQuantity = (q?: { partner?: unknown } | null): number => (q?.partner ? MAX_BULK_QTY : MAX_QTY);

export function emptyForm(): QuotationForm {
  return {
    saleType: '', company: { legalName: '', gstin: '' }, billingSame: true,
    billing: { addressLine1: '', addressLine2: '', city: '', postalCode: '' },
    customer: { name: '', email: '', phone: '', alternatePhone: '' }, whatsappOptIn: true,
    address: { houseNumber: '', addressLine1: '', landmark: '', addressLine2: '', city: '', state: '', postalCode: '' },
    lines: [], notes: '', discountPercent: '', discountReason: '', confirmNotPaid: false,
  };
}

/** "New order for this customer": an empty form carrying an earlier order's customer and address (RV web ?from=). */
export function formForCustomerOf(o: {
  customer: { name?: string; email?: string; phone?: string; alternatePhone?: string };
  shippingAddress?: Partial<FormAddress> | null;
}): QuotationForm {
  const a = o.shippingAddress ?? {};
  return {
    ...emptyForm(),
    customer: { name: o.customer.name ?? '', email: o.customer.email ?? '', phone: o.customer.phone ?? '', alternatePhone: o.customer.alternatePhone ?? '' },
    address: {
      houseNumber: a.houseNumber ?? '', addressLine1: a.addressLine1 ?? '', landmark: a.landmark ?? '', addressLine2: a.addressLine2 ?? '',
      city: a.city ?? '', state: a.state ?? '', postalCode: a.postalCode ?? '',
    },
  };
}

/** The form as RV web opens it for an edit: exactly what the server saved. */
export function formFromQuotation(q: SalesQuotation): QuotationForm {
  const a = q.shippingAddress ?? {};
  const bill = q.buyer?.billingAddress ?? null;
  return {
    saleType: q.buyer?.type === 'enterprise' ? 'b2b' : 'b2c',
    company: { legalName: q.buyer?.legalName ?? '', gstin: q.buyer?.gstin ?? '' },
    billingSame: !bill || (bill.addressLine1 === a.addressLine1 && bill.postalCode === a.postalCode),
    billing: { addressLine1: bill?.addressLine1 ?? '', addressLine2: bill?.addressLine2 ?? '', city: bill?.city ?? '', postalCode: bill?.postalCode ?? '' },
    customer: { name: q.customer.name ?? '', email: q.customer.email ?? '', phone: q.customer.phone ?? '', alternatePhone: q.customer.alternatePhone ?? '' },
    whatsappOptIn: q.customer.whatsappOptIn ?? true,
    address: {
      houseNumber: a.houseNumber ?? '', addressLine1: a.addressLine1 ?? '', landmark: a.landmark ?? '', addressLine2: a.addressLine2 ?? '',
      city: a.city ?? '', state: a.state ?? '', postalCode: a.postalCode ?? '',
    },
    lines: q.items.map((l, i) => (l.custom
      ? { key: `custom:q${i}`, custom: true, productId: '', variantId: null, name: l.name, listPrice: 0, quantity: l.quantity, offer: String(l.price) }
      : {
        key: `${l.product ?? ''}:${l.variantId ?? ''}`, custom: false, productId: l.product ?? '', variantId: l.variantId ?? null,
        name: l.variantLabel ? `${l.name} — ${l.variantLabel}` : l.name,
        // listPrice is stored only when the line was marked down.
        listPrice: l.listPrice ?? l.price, quantity: l.quantity, offer: l.listPrice ? String(l.price) : '',
      })),
    notes: q.notes ?? '',
    discountPercent: q.discount?.percent ? String(q.discount.percent) : '',
    discountReason: q.discount?.reason ?? '',
    confirmNotPaid: false,
  };
}

/** Picking a product again adds one more of it (up to `max`), as on RV web. */
export function addProduct(lines: FormLine[], p: SalesProduct, v?: SalesProduct['variants'][number], max = MAX_QTY): FormLine[] {
  const key = `${p.id}:${v?.id ?? ''}`;
  if (lines.some((l) => l.key === key)) {
    return lines.map((l) => (l.key === key ? { ...l, quantity: Math.min(max, l.quantity + 1) } : l));
  }
  return [...lines, {
    key, custom: false, productId: p.id, variantId: v?.id ?? null, name: v ? `${p.name} — ${v.label}` : p.name,
    listPrice: v ? v.price : p.price, quantity: 1, offer: '',
  }];
}

export function customLine(name: string, seq: number): FormLine {
  return { key: `custom:${seq}`, custom: true, productId: '', variantId: null, name: name.trim().slice(0, 150), listPrice: 0, quantity: 1, offer: '' };
}

/** Move a line up (-1) or down (+1); the PDF prints them in this order. Never wraps. */
export function moveLine(lines: FormLine[], index: number, direction: -1 | 1): FormLine[] {
  const to = index + direction;
  if (index < 0 || index >= lines.length || to < 0 || to >= lines.length) return lines;
  const next = [...lines];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** The typed price as a number; NaN when it is not one (a custom item has no fallback). */
export function offerOf(l: FormLine): number {
  const n = l.offer.trim() === '' ? (l.custom ? NaN : l.listPrice) : Number(l.offer);
  return Number.isFinite(n) ? n : NaN;
}

export function lineProblem(l: FormLine): string {
  if (l.quantity < 1) return 'Enter the quantity';
  const o = offerOf(l);
  if (l.custom) {
    if (l.name.trim().length < 2) return 'Name this item';
    if (!Number.isFinite(o) || o < 1) return 'Enter the price (at least ₹1)';
    return '';
  }
  if (!Number.isFinite(o) || o < 1) return 'Offer must be at least ₹1';
  if (o > l.listPrice) return 'Can’t be more than the website price';
  return '';
}

/** Typo guard (offerGuard.ts): under half the website price is usually a dropped zero. */
export const isDeepDiscount = (l: FormLine): boolean => {
  const o = offerOf(l);
  return !l.custom && Number.isFinite(o) && l.listPrice > 0 && o < l.listPrice * 0.5;
};

/** '' = fine (including "no discount"). The server enforces the same (utils/quoteDiscount.js). */
export function discountRuleProblem(percentText: string, reason: string): string {
  const raw = percentText.trim();
  if (raw === '') return '';
  const p = Number(raw);
  if (!Number.isFinite(p) || p < 0) return 'Enter the discount as a percentage, e.g. 5 or 2.5.';
  if (p === 0) return '';
  if (Math.abs(Math.round(p * 100) - p * 100) > 1e-6) return 'Use at most 2 decimals, e.g. 7.25.';
  if (p >= 100) return 'The discount must be less than 100%.';
  if (reason.trim().length < 3) return 'Write the reason for the discount.';
  return '';
}

/**
 * The first thing to fix before saving, in RV web's order; '' when it can go.
 * The address is only checked for being filled in — the server's own address
 * rule (utils/deliveryAddress.js) answers with its message if it is not good enough.
 */
export function formProblem(f: QuotationForm, o: { needsNotPaidCheck?: boolean } = {}): string {
  const b2b = f.saleType === 'b2b';
  if (!f.saleType) return 'Choose B2B (business) or B2C (retail customer).';
  if (b2b && f.company.legalName.trim().length < 2) return 'B2B: enter the company name.';
  if (b2b && !/^[0-9A-Za-z]{15}$/.test(f.company.gstin.trim())) return 'B2B: enter the 15-character GSTIN.';
  if (b2b && !f.billingSame && (!f.billing.addressLine1.trim() || !f.billing.city.trim() || !/^\d{6}$/.test(f.billing.postalCode.trim()))) {
    return 'B2B: enter the billing address, city and 6-digit PIN code.';
  }
  if (f.customer.name.trim().length < 2) return 'Enter the customer’s name.';
  const phone = mobileProblem(f.customer.phone);
  if (phone) return `Mobile number: ${phone}.`;
  const alt = altMobileProblem(f.customer.alternatePhone, f.customer.phone);
  if (alt) return `Alternative phone number: ${alt}.`;
  if (!f.address.houseNumber.trim()) return 'Delivery address: enter the house name or flat / building number.';
  if (!f.address.addressLine1.trim()) return 'Delivery address: enter the street and area.';
  if (!f.address.landmark.trim()) return 'Delivery address: enter a landmark.';
  if (f.address.city.trim().length < 2 || f.address.state.trim().length < 2) return 'Delivery address: enter the city and state.';
  if (!/^\d{6}$/.test(f.address.postalCode.trim())) return 'Delivery address: enter the 6-digit PIN code.';
  if (f.lines.length === 0) return 'Add at least one product.';
  if (f.lines.some((l) => lineProblem(l))) return 'Fix the items marked in red.';
  if (!b2b) {
    const d = discountRuleProblem(f.discountPercent, f.discountReason);
    if (d) return `Discount: ${d}`;
  }
  if (o.needsNotPaidCheck && !f.confirmNotPaid) return 'Confirm that the customer has not paid yet.';
  return '';
}

/**
 * The body RV web sends to POST / PUT /staff/sales/quotations. Product ids,
 * quantities, the price the seller offers per item and the discount PERCENT —
 * never a line total, a discount amount or a quotation total: the server
 * re-prices each catalogue line and works those out.
 */
export type BodyItem =
  | { custom: true; name: string; quantity: number; price: number }
  | { product: string; variantId: string | null; quantity: number; offerPrice: number | null };

export function quotationBody(f: QuotationForm, o: { needsNotPaidCheck?: boolean } = {}) {
  const b2b = f.saleType === 'b2b';
  const phone = normalizeMobile(f.customer.phone);
  const name = f.customer.name.trim();
  const percent = f.discountPercent.trim() === '' ? 0 : Number(f.discountPercent);
  const notes = f.notes.trim();
  return {
    customer: {
      name, email: f.customer.email.trim(), phone,
      alternatePhone: f.customer.alternatePhone.trim() ? normalizeMobile(f.customer.alternatePhone) : '',
      whatsappOptIn: f.whatsappOptIn,
    },
    shippingAddress: { ...f.address, fullName: name, phone },
    items: f.lines.map((l): BodyItem => (l.custom
      ? { custom: true, name: l.name.trim(), quantity: l.quantity, price: Number(l.offer) }
      : { product: l.productId, variantId: l.variantId, quantity: l.quantity, offerPrice: l.offer.trim() === '' ? null : Number(l.offer) })),
    ...(notes ? { notes } : {}),
    discount: !b2b && percent > 0 ? { percent, reason: f.discountReason.trim() } : null,
    buyer: b2b
      ? {
        type: 'enterprise' as const,
        legalName: f.company.legalName.trim(),
        gstin: f.company.gstin.trim().toUpperCase(),
        billingAddress: f.billingSame
          // A bill-to has no house-number field: fold it into line 1.
          ? {
            addressLine1: [f.address.houseNumber.trim(), f.address.addressLine1.trim()].filter(Boolean).join(', '),
            addressLine2: f.address.addressLine2, city: f.address.city, postalCode: f.address.postalCode,
          }
          : f.billing,
      }
      : { type: 'individual' as const },
    ...(o.needsNotPaidCheck ? { confirmNotPaid: f.confirmNotPaid } : {}),
  };
}

/** May this quotation be edited? Open / expired always; accepted only while the server says so. */
export function editState(q: Pick<SalesQuotation, 'status' | 'editAfterAccept'>): { allowed: boolean; reason: string; reopening: boolean; needsNotPaidCheck: boolean } {
  const reopening = q.status === 'accepted';
  const allowed = q.status === 'open' || q.status === 'expired' || (reopening && q.editAfterAccept?.allowed === true);
  return {
    allowed,
    reason: allowed ? '' : q.editAfterAccept?.reason || `This quotation is ${q.status.replace('_', ' ')} and can no longer be edited.`,
    reopening: allowed && reopening,
    needsNotPaidCheck: allowed && reopening && q.editAfterAccept?.payDetailsShared === true,
  };
}

/** Above the limit and not approved for these prices: it cannot be shared yet. */
export const approvalBlocks = (a?: { state: string } | null): boolean => !!a && a.state !== 'not_needed' && a.state !== 'approved';

/** The WhatsApp text RV web shares (the PDF is attached by hand). `total` and `validUntil` are already formatted. */
export function quotationMessage(q: { number: string; customer: { name?: string } }, total: string, validUntil: string): string {
  const first = (q.customer.name ?? '').trim().split(/\s+/)[0] || 'there';
  return [
    `Hi ${first}, thank you for your interest in Autobacs India.`,
    `Please find our quotation ${q.number} for ${total}.`,
    `Prices are held until ${validUntil}.`,
    'Once you confirm, we will share the payment details.',
  ].join('\n');
}

// ── customers (B2B / B2C) ────────────────────────────────────────────────────

export type AccountChoice = 'business' | 'personal';
export type BusinessForm = { legalName: string; tradeName: string; gstin: string };

export const accountTypeLabel = (t: string | null | undefined) => (t === 'enterprise' ? 'Business (B2B)' : 'Personal (B2C)');

/** Field problems before the call; the server checks the GSTIN itself (check digit included). */
export function accountChangeProblems(choice: AccountChoice | null, f: BusinessForm, reason: string): Partial<Record<'choice' | 'legalName' | 'gstin' | 'reason', string>> {
  const e: Partial<Record<'choice' | 'legalName' | 'gstin' | 'reason', string>> = {};
  if (!choice) e.choice = 'Choose Personal or Business';
  if (choice === 'business') {
    if (!f.legalName.trim()) e.legalName = 'Enter the company name (as registered for GST)';
    if (!/^[0-9A-Z]{15}$/.test(f.gstin.replace(/\s/g, '').toUpperCase())) e.gstin = 'Enter the 15-character GSTIN';
  }
  if (reason.trim().length < 3) e.reason = 'Write a short reason (at least 3 characters)';
  return e;
}

/** PUT /staff/customers/:id/account-type — `expectedType` is the type this screen showed (stale → 409). */
export function accountTypeBody(choice: AccountChoice, f: BusinessForm, reason: string, expectedType: string) {
  const tradeName = f.tradeName.trim();
  return {
    accountType: choice,
    ...(choice === 'business'
      ? { business: { legalName: f.legalName.trim(), ...(tradeName ? { tradeName } : {}), gstin: f.gstin.replace(/\s/g, '').toUpperCase() } }
      : {}),
    reason: reason.trim(),
    expectedType,
  };
}

/** One earlier version of a quotation, in RV web's words. The amounts are the server's. */
export const revisionLine = (r: NonNullable<SalesQuotation['revisions']>[number]): string => [
  `v${r.version} ${rupees(r.totalAmount)}${r.discount?.percent ? ` (discount ${r.discount.percent}%)` : ''}`,
  r.wasAccepted ? 'had been accepted, its unpaid order was cancelled' : '',
  `changed ${formatWhen(r.savedAt)}${r.savedByName ? ` by ${r.savedByName}` : ''}`,
].filter(Boolean).join(' · ');
