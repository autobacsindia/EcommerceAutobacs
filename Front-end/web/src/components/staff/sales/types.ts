/** Shapes returned by the /staff sales endpoints (Back-end services/salesOrderService.js). */
import type { InstallerStatus } from '@/components/installerRequests/api';
import type { LineStage } from '@/components/staff/work/types';
import type { OrderCollection, RowExtras } from '@/components/payments/extras/OrderCollection';
import type { PayLaterState } from '@/components/payments/payLater/api';
import type { OrderNet } from '@/components/orders/OrderNetSummary';

/** B2B / B2C on a GTM quotation or order (Back-end utils/salesType.js shapeSalesType). */
export type SalesTypeCheck = {
  status: 'pending' | 'approved';
  type: 'b2b' | 'b2c' | null;
  byName: string | null;
  role: 'accounts' | 'admin' | null;
  at: string | null;
  note: string;
  /** Every later change of the type, newest first (Back-end utils/salesType.js shapeChange). */
  changes?: SalesTypeChange[];
};
/** One B2B ↔ B2C change by accounts / the admin, kept for good. */
export type SalesTypeChange = {
  at: string | null;
  byName: string | null;
  role: 'accounts' | 'admin' | null;
  from: 'b2b' | 'b2c';
  to: 'b2b' | 'b2c';
  fromLabel: 'B2B' | 'B2C';
  toLabel: 'B2B' | 'B2C';
  reason: string;
  payLaterEffect: 'none' | 'withdrawn' | 'kept_shipped_unpaid';
  /** Server-written, e.g. "Ship before payment was taken back…". */
  payLaterNote: string | null;
};
/** Can accounts switch this order to the other type now (Back-end salesTypeService typeChangeOption). */
export type SalesTypeChangeOption = {
  to: 'b2b' | 'b2c';
  toLabel: 'B2B' | 'B2C';
  allowed: boolean;
  why: string | null;
};
export type SalesTypeInfo = {
  type: 'b2b' | 'b2c';
  label: 'B2B' | 'B2C';
  /** Server-written, e.g. "Retail order — offer applied: 10% off (Black Friday)." */
  reason: string;
  shipBeforePayment: 'allowed' | 'needs_check';
  company: { legalName: string; gstin: string } | null;
  /** Accounts' check; null on orders made before it existed. */
  check: SalesTypeCheck | null;
  /** Red note, e.g. changed to B2C after it shipped unpaid. */
  alert?: string | null;
};
/** The quotation's buyer, for the form (enterprise = B2B). */
export type QuotationBuyer = {
  type: 'individual' | 'enterprise';
  legalName: string;
  gstin: string;
  billingAddress: { addressLine1?: string; addressLine2?: string; city?: string; postalCode?: string } | null;
};

export type SalesOrderItem = {
  /** Catalogue product (null for a custom item) — for the "open on the website" link. */
  productId?: string | null;
  variantId?: string | null;
  name: string;
  variantLabel: string | null;
  quantity: number;
  price: number;
  /** Catalogue price when the line was sold at an offer; null = full price. */
  listPrice: number | null;
  /** Not in the catalogue — named and priced by the seller. */
  custom?: boolean;
};

/** One payment request on a quotation-first order (its own Razorpay link). */
export type PaymentPart = {
  id: string;
  n: number;
  amount: number;
  status: 'pending' | 'paid' | 'expired' | 'cancelled';
  /** Only while it can be paid. */
  url: string | null;
  expiresAt: string;
  paidAt: string | null;
};

export type PaymentSummary = {
  parts: PaymentPart[];
  amountPaid: number;
  /** Paid + still waiting. */
  amountRequested: number;
  /** What no link covers yet. */
  amountToRequest: number;
};

export type PayMethod = 'bank' | 'upi_qr' | 'other';
export type PayDetails = {
  method: PayMethod;
  bank: { accountName: string; accountNumber: string; ifsc: string; bankName: string } | null;
  upiId: string;
  hasQr: boolean;
  note: string;
  setBy: string;
  setAt: string | null;
};

/** Above this, a GPay / UPI payment is asked to come by bank transfer (the server prints the same). */
export const QR_LIMIT = 50000;
export const QR_LIMIT_NOTE = 'For amounts above ₹50,000, please pay by bank transfer.';
export const payDetailsQrHref = (orderId: string) => `/api/v1/staff/sales/orders/${encodeURIComponent(orderId)}/pay-details/qr`;

/** The WhatsApp text: the same lines the PDF and #accounts get (utils/salesPayDetails.js). */
export function payDetailsMessage(o: { orderNumber: string; totalAmount: number; customer: { name: string } }, d: PayDetails, fmt: (n: number) => string): string {
  const first = o.customer.name.trim().split(/\s+/)[0] || 'there';
  const bank = (b: NonNullable<PayDetails['bank']>) => [
    `Account name: ${b.accountName}`, `Account number: ${b.accountNumber}`, `IFSC: ${b.ifsc}`, ...(b.bankName ? [`Bank: ${b.bankName}`] : []),
  ];
  const lines = [`Hi ${first}, thank you for your order ${o.orderNumber}. Amount to pay: ${fmt(o.totalAmount)}.`, ''];
  if (d.method === 'bank' && d.bank) lines.push('Pay by bank transfer (NEFT / RTGS / IMPS):', ...bank(d.bank));
  if (d.method === 'upi_qr') {
    lines.push(`Pay by GPay / UPI: scan the QR we sent${d.upiId ? ` or pay to ${d.upiId}` : ''}.`);
    if (o.totalAmount > QR_LIMIT) lines.push(QR_LIMIT_NOTE);
    if (d.bank) lines.push('', 'Bank transfer:', ...bank(d.bank));
  }
  if (d.method === 'other') lines.push(d.note);
  else if (d.note) lines.push('', d.note);
  lines.push('', 'After paying, please send us the payment screenshot or the UTR / transaction number.');
  return lines.join('\n');
}

export type SalesOrder = {
  id: string;
  /** "Customer needs an installer" (null when nobody marked it). */
  installer?: InstallerStatus | null;
  orderNumber: string;
  createdAt: string;
  /** When the money arrived; null while unpaid. The list sorts by this, else createdAt. */
  paidAt?: string | null;
  /** Pinned by me: on top of page 1 (personal). */
  pinned?: boolean;
  status: string;
  paymentStatus: string;
  totalAmount: number;
  /** Σ lines before the quotation discount (= totalAmount when there is none). */
  subtotal?: number;
  /** The accepted quotation's % discount, staff view. */
  discount?: QuoteDiscount | null;
  /** The quotation this order came from (single-order read only). */
  quotation?: { id: string; number: string } | null;
  items: SalesOrderItem[];
  customer: { name: string; email: string; phone: string; alternatePhone?: string; whatsappOptIn?: boolean };
  shippingAddress: {
    fullName?: string;
    phone?: string;
    alternatePhone?: string;
    houseNumber?: string;
    addressLine1?: string;
    addressLine2?: string;
    landmark?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  } | null;
  salesPerson: string;
  /** Sales-panel order, or a website order (team workflow). */
  source?: 'sales' | 'website';
  /** Where the team workflow has got to; null for orders paid before it existed. */
  workflowSummary?: string | null;
  /** The stage behind `workflowSummary`, for its colour. */
  workflowStage?: LineStage | null;
  /** null once paid / closed. */
  linkState: 'active' | 'expired' | null;
  /** "Ship before payment" (admin-approved): null on an ordinary order. */
  payLater?: PayLaterState | null;
  salesType?: SalesTypeInfo | null;
  /** B2B / B2C on every order, website ones too (Back-end salesTypeOf). */
  buyerType?: 'b2b' | 'b2c';
  /** The customer's GSTIN (B2B orders); null when none or this viewer doesn't see it. */
  gstNumber?: string | null;
  paymentLinkUrl: string | null;
  paymentLinkExpiresAt: string | null;
  razorpayPaymentId: string | null;
  paymentMethod: string | null;
  /** 'parts': quotation-first order, paid through payment requests; 'link': older single link. */
  paymentFlow?: 'link' | 'parts';
  payment?: PaymentSummary;
  /** Extra charges on top of the original total (null when none). Lists and detail. */
  /** After money sent back (refunds, price corrections): server's figure, null when none. */
  net?: OrderNet | null;
  extras?: RowExtras | null;
  /** The order page header: original + extras = total to collect, paid, balance (detail only). */
  collection?: OrderCollection;
  /** A bank transfer is recorded and waiting for accounts to find it in the bank. */
  bankTransferPending?: boolean;
  /** Paid by bank transfer: what accounts confirmed. */
  offlinePayment?: { method: 'bank_transfer'; reference: string; confirmedBy: string } | null;
  /** How the customer is told to pay besides (or instead of) a Razorpay link. */
  payDetails?: PayDetails | null;
  hold?: SalesHold | null;
  /** What the seller may edit now, and why the rest is locked (single-order read only). */
  edit?: SalesOrderEdit;
};

export type SalesOrderEdit = {
  delivery: { allowed: boolean; reason: string | null };
  products: { allowed: boolean; reason: string | null; quotationId: string | null };
  /** Saved corrections to the delivery details, newest first. */
  changes: { at: string; by: string; reason: string; fields: { label: string; from: string; to: string }[] }[];
};

export type QuotationLine = {
  product: string | null;
  variantId: string | null;
  variantLabel: string | null;
  custom: boolean;
  name: string;
  image: string;
  quantity: number;
  price: number;
  listPrice: number | null;
};

/** "On hold — customer thinking" on a quotation or an unpaid order; null when not held. */
export type SalesHold = {
  since: string | null;
  /** Follow-up date (start of that day, India time). */
  until: string;
  note: string;
  by: string;
  /** The follow-up date has arrived: the record is back in the active list. */
  due: boolean;
};

/**
 * A percentage off the whole quotation. The server computes `amount` (whole rupees)
 * from the lines and the percent; the panel only sends percent + reason. `byName`
 * and `reason` are staff-only — the customer's PDF shows just "Discount (5%)".
 */
export type QuoteDiscount = {
  percent: number;
  amount: number;
  reason: string;
  byName: string | null;
  at: string | null;
};

/** Whether an ACCEPTED quotation can still be edited (its order is wholly unpaid). */
export type EditAfterAccept = {
  allowed: boolean;
  reason: string | null;
  /** The customer was given bank / QR details: the seller must confirm they have not paid. */
  payDetailsShared: boolean;
};

/** Which kind of lead a quotation was made from: website / GTM leads, or Meta leads. */
export type QuoteLeadKind = 'lead' | 'meta';
/** "From lead: …" on a quotation. */
export type QuoteLead = { kind: QuoteLeadKind; id: string; name: string };

/** Where a lead lives in the panel. */
export function leadHref(kind: QuoteLeadKind, id: string): string {
  return kind === 'meta'
    ? `/team/meta-leads?open=${encodeURIComponent(id)}`
    : `/team/leads?status=all&open=${encodeURIComponent(id)}`;
}

export type Quotation = {
  /** Made from this lead; null / absent when made without one (or by an older server). */
  lead?: QuoteLead | null;
  buyer?: QuotationBuyer;
  salesType?: SalesTypeInfo;
  id: string;
  /** "QT-7F3A91C2", or "QT-7F3A91C2-v2" from the second version. */
  number: string;
  version: number;
  status: 'open' | 'expired' | 'accepted' | 'cancelled';
  customer: { name: string; email: string; phone: string; alternatePhone?: string; whatsappOptIn?: boolean };
  shippingAddress: SalesOrder['shippingAddress'];
  items: QuotationLine[];
  /** Σ lines, before the discount. */
  subtotal: number;
  discount: QuoteDiscount | null;
  /** subtotal − discount: what the customer is asked to pay. */
  totalAmount: number;
  notes: string;
  validUntil: string;
  salesPerson: string | null;
  /** Set once the customer accepted. */
  orderId: string | null;
  createdAt: string;
  updatedAt: string;
  revisions: {
    version: number;
    totalAmount: number;
    discount: QuoteDiscount | null;
    savedAt: string;
    savedByName: string | null;
    /** That version had been accepted; the edit cancelled its unpaid order. */
    wasAccepted: boolean;
  }[];
  hold?: SalesHold | null;
  /** Only on a single accepted quotation (GET /staff/sales/quotations/:id). */
  editAfterAccept?: EditAfterAccept;
  /** "Above 10%: prior approval mandatory" (server: utils/discountApproval.js). */
  approval?: QuotationApproval;
  /** An item coming later, sold as a pre-order (server: services/onOrderService.js). */
  onOrder?: OnOrder | null;
  /** Sent by a Carkart bulk buyer from the Partner app; null / absent otherwise. */
  partner?: CarkartRequest | null;
};

export type OnOrderStep = { decision: 'approved' | 'rejected'; byName: string; at: string; note: string };
export type OnOrder = {
  status: 'accounts' | 'approved' | 'rejected';
  expectedBy: string;
  note: string;
  sentAt: string;
  sentByName: string;
  accounts: OnOrderStep | null;
  /** The customer's private link: only once Accounts has approved. */
  link: string | null;
};

/** Back-end services/partnerQuotationService.js. */
export type CarkartRequest = {
  companyName: string;
  /** The buyer's own note. */
  note: string;
  requestedAt: string;
  /** No seller has taken it yet. */
  unclaimed: boolean;
  /** The buyer can see and accept the current version. */
  shared: boolean;
  sharedAt: string | null;
  sharedByName: string | null;
};

/**
 * Where a quotation stands on discount approval. Worked out on the server from
 * the saved prices vs the website price; the panel only shows it.
 *   not_needed — 10% or less: nothing changes
 *   needed     — above 10%, not asked yet (or the prices changed since)
 *   pending / approved / rejected — for these exact prices
 */
export type QuotationApproval = {
  state: 'not_needed' | 'needed' | 'pending' | 'approved' | 'rejected';
  threshold: number;
  /** The deeper of the line and whole-quotation discount, vs the website price. */
  percent: number;
  maxLinePercent: number;
  totalPercent: number;
  /** Fingerprint of the prices — sent back with a decision so a stale screen is refused. */
  priceKey: string | null;
  reason: string | null;
  requestedByName: string | null;
  requestedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  note: string | null;
  /** Only on a single quotation: may this viewer approve / reject the waiting request? */
  canDecide?: boolean;
};

/** Can't be shared or accepted yet: above 10% and not approved for these prices. */
export const approvalBlocks = (a?: QuotationApproval | null) => !!a && a.state !== 'not_needed' && a.state !== 'approved';

/**
 * The form's check of the discount boxes — the same rules the server enforces
 * (utils/quoteDiscount.js), so the seller hears about a problem before saving.
 * '' = fine (including "no discount").
 */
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

/** "5%", "2.5%" — the percent as people write it. */
export const percentText = (p: number) => `${Number(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;

/**
 * A PREVIEW of the server's discount maths (utils/quoteDiscount.js) for the form:
 * whole rupees, half-up. The saved quotation shows the server's figure; this one is
 * never sent.
 */
export function previewDiscount(subtotal: number, percent: number): { amount: number; total: number } {
  const subtotalPaise = Math.round((Number(subtotal) || 0) * 100);
  const bp = Math.round((Number(percent) || 0) * 100);
  const amountRupees = bp > 0 ? Math.round((subtotalPaise * bp) / 1000000) : 0;
  return { amount: amountRupees, total: (subtotalPaise - amountRupees * 100) / 100 };
}

/** How many rows a list's search matches and what they add up to (first page only; counting stops at 1,000). */
export type ListSummary = {
  count: number; total: number | null; capped: boolean;
  /** Order processing with pay-later orders in it: `total` is money that arrived, this is still owed. */
  notPaid?: { count: number; total: number | null };
};
export type QuotationPage = { quotations: Quotation[]; nextCursor: string | null; scope: 'mine' | 'team'; summary?: ListSummary };
/** "Quotes to chase": an open quotation nobody has touched for `chaseAfterDays`. */
export type QuoteToChase = {
  id: string;
  number: string;
  customer: { name: string; phone: string };
  totalAmount: number;
  sentAt: string;
  daysSinceSent: number;
  lastTouchedAt: string;
  daysIdle: number;
  validUntil: string;
  salesPerson: string | null;
};
export type QuoteChasePage = {
  quotes: QuoteToChase[];
  nextCursor: string | null;
  chaseAfterDays: number;
  scope: 'mine' | 'team';
  summary?: ListSummary;
};
/** The sales lists' "Salesman" choices: the head and admin get the team, a seller none. */
export type SalesFilterOptions = { sellers: { id: string; name: string }[] };

/** The quotation PDF (opened in a new tab to view, download or share). */
export const quotationPdfHref = (quotationId: string) =>
  `/api/v1/staff/sales/quotations/${encodeURIComponent(quotationId)}/pdf`;

/** The payment-request PDF: every part with its amount, link and QR. */
export const paymentRequestHref = (orderId: string) =>
  `/api/v1/staff/sales/orders/${encodeURIComponent(orderId)}/payment-request`;

export type SalesOrderPage = { success: boolean; orders: SalesOrder[]; nextCursor: string | null; scope?: 'mine' | 'team'; summary?: ListSummary };

export type SalesProduct = {
  id: string;
  name: string;
  sku: string;
  image: string;
  price: number;
  available: boolean;
  variants: { id: string; label: string; price: number; available: boolean }[];
};

export const errorMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || fallback;

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const paise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Rupees, showing paise only when there are any (an offer can be ₹4,499.50). */
export const rupees = (n: number) => (Number.isInteger(Math.round(n * 100) / 100) ? whole : paise).format(n);

/**
 * The quotation PDF for a sales order (opened in a new tab to view, download or
 * share). Prices come from the order on the server — the PDF cannot differ from
 * what the payment link charges.
 */
export const quotationHref = (orderId: string) => `/api/v1/staff/sales/orders/${encodeURIComponent(orderId)}/quotation`;
