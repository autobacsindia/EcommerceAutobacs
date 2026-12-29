/**
 * An order's price breakdown, delivery address and extra charges, read from
 * GET /orders/:id. Pure, so it runs under `node --test`.
 *
 * THE MONEY RULE: every amount here is the SERVER's — the order's own stored
 * snapshot (subtotalBeforeTax, tax, deliveryFees, discount, totalAmount), the
 * server's `net` after refunds, Razorpay's confirmed `gatewayOffer`, and the
 * server's extra-charge totals. Nothing is recomputed from today's prices. The one
 * piece of arithmetic is customerFeeLines(), which only regroups the server's own
 * fee lines the way the website, the order email and the PDF do (sum in paise, so
 * the rows still add up to the same "Delivery fees charged").
 */

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const optNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// ── delivery fees ───────────────────────────────────────────────────────────

export interface FeeLine { code: string; label: string; amount: number }

/** Mirror of the website's lib/checkout/customerFeeLines.ts (owner, 2026-12-17). */
const FOLDED = new Set(['docket', 'fuel', 'payment']);
const paise = (n: number) => Math.round((Number(n) || 0) * 100);

export function customerFeeLines(lines: readonly FeeLine[]): FeeLine[] {
  const folded = lines.filter((l) => FOLDED.has(l.code));
  if (!folded.length) return [...lines];
  const extra = folded.reduce((sum, l) => sum + paise(l.amount), 0);
  const kept = lines.filter((l) => !FOLDED.has(l.code));
  const target = kept.findIndex((l) => l.code === 'shipping');
  if (target === -1) return [{ code: 'shipping', label: 'Shipping fee', amount: extra / 100 }, ...kept];
  return kept.map((l, i) => (i === target ? { ...l, amount: (paise(l.amount) + extra) / 100 } : l));
}

export interface DeliveryFeesView {
  lines: FeeLine[];
  /** Fees before any waiver. */
  total: number;
  /** What was actually charged. */
  charged: number;
  /** A festival offer made delivery free (code e.g. BLACKFRIDAY). */
  offer: { code: string; applied: boolean; saving: number };
}

// ── refunds and corrections (server `net`) ──────────────────────────────────

export interface NetCorrection { id: string; amount: number; reasonLabel: string; lineName: string; paid: boolean; paidAt: string | null }

export interface NetView {
  corrections: number;
  correctionsOwed: number;
  refunded: number;
  finalAmount: number;
  fullyRefunded: boolean;
  rows: NetCorrection[];
}

// ── refund information (`refundDetails`) ─────────────────────────────────────

export interface RefundInfo { amount: number; status: string; method: string }

/** Older orders carry an empty refund record nobody asked for: only a dated or non-zero one is real. */
export function toRefundInfo(v: unknown): RefundInfo | null {
  const r = obj(v);
  if (!r || !(str(r.requestedAt) || num(r.amount) > 0)) return null;
  return { amount: num(r.amount), status: str(r.status), method: str(r.refundMethod) };
}

const REFUND_STATUS: Record<string, string> = {
  pending: 'Being arranged',
  processing: 'On its way',
  completed: 'Refunded',
  failed: 'Delayed. Our team will contact you',
};
const REFUND_METHOD: Record<string, string> = {
  original_payment: 'Original payment method',
  store_credit: 'Store credit',
  bank_transfer: 'Bank transfer',
  offline: 'Paid to you directly',
};
const spaced = (code: string) => {
  const words = code.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** "Refunded" only when the server says the refund is completed. */
export const refundStatusLabel = (status: string): string => REFUND_STATUS[status] ?? spaced(status);
export const refundMethodLabel = (method: string): string => REFUND_METHOD[method] ?? spaced(method);

// ── extra charges ───────────────────────────────────────────────────────────

export interface ExtraCharge {
  id: string;
  amount: number;
  reason: string;
  statusLabel: string;
  payUrl: string | null;
  hasReceipt: boolean;
}

export interface OrderMoney {
  subtotalBeforeTax: number | null;
  tax: number;
  /** null on older orders: then `shippingCost` is the one Shipping row. */
  deliveryFees: DeliveryFeesView | null;
  shippingCost: number;
  savings: { discount: number; deliveryFees: number; total: number } | null;
  discount: number;
  discountPercent: number | null;
  total: number;
  /** A price change the customer paid after ordering: the total then includes it. */
  priceUpdate: { added: number; gst: number } | null;
  gatewayOffer: { name: string; discount: number; amountPaid: number } | null;
  net: NetView | null;
  /** The order's own refund record (whole-order refund), once one was really requested. */
  refund: RefundInfo | null;
  extras: ExtraCharge[];
  extraTotals: { extrasPaid: number; finalAmount: number } | null;
  /** EMI: the plan's label, shown with the bank-interest caveat. */
  emiLabel: string | null;
}

function toCorrection(c: unknown, lineName: string): NetCorrection | null {
  const o = obj(c);
  if (!o) return null;
  return {
    id: str(o.id) || `${lineName}-${num(o.amount)}`,
    amount: num(o.amount),
    reasonLabel: str(o.reasonLabel),
    lineName,
    paid: o.paid === true,
    paidAt: str(o.paidAt) || null,
  };
}

function toNet(v: unknown): NetView | null {
  const n = obj(v);
  if (!n || !(num(n.sentBack) > 0)) return null;
  const rows = [
    ...arr(n.lines).flatMap((l) => {
      const line = obj(l);
      return line ? arr(line.corrections).map((c) => toCorrection(c, str(line.name))) : [];
    }),
    ...arr(n.feeCorrections).map((c) => toCorrection(c, '')),
  ].filter((r): r is NetCorrection => r !== null);
  return {
    corrections: num(n.corrections),
    correctionsOwed: num(n.correctionsOwed),
    refunded: num(n.refunded),
    finalAmount: num(n.finalAmount),
    fullyRefunded: n.fullyRefunded === true,
    rows,
  };
}

function toFees(v: unknown): DeliveryFeesView | null {
  const f = obj(v);
  if (!f) return null;
  const offer = obj(f.offer);
  const lines = arr(f.lines)
    .map((l) => obj(l))
    .filter((l): l is Record<string, unknown> => !!l)
    .map((l) => ({ code: str(l.code), label: str(l.label) || 'Delivery fee', amount: num(l.amount) }));
  return {
    lines: customerFeeLines(lines),
    total: num(f.total),
    charged: num(f.charged),
    offer: { code: str(offer?.code), applied: offer?.applied === true, saving: num(offer?.saving) },
  };
}

/** Read the money parts of GET /orders/:id. Missing parts are null / empty, never guessed. */
export function toOrderMoney(raw: Record<string, unknown>): OrderMoney {
  const pu = obj(raw.priceUpdate);
  const go = obj(raw.gatewayOffer);
  const savings = obj(raw.savings);
  const sales = obj(raw.salesDiscount);
  const totals = obj(raw.extraChargeTotals);
  const payment = obj(raw.payment);
  const emi = obj(obj(payment?.methodDetails)?.emi);
  return {
    // A price change paid after ordering restates the subtotal, tax and total (as the website does).
    subtotalBeforeTax: optNum(pu?.subtotalBeforeTax) ?? optNum(raw.subtotalBeforeTax),
    tax: optNum(pu?.tax) ?? num(raw.tax),
    deliveryFees: toFees(raw.deliveryFees),
    shippingCost: num(raw.shippingCost),
    savings: savings ? { discount: num(savings.discount), deliveryFees: num(savings.deliveryFees), total: num(savings.total) } : null,
    discount: num(raw.discount),
    discountPercent: optNum(sales?.percent),
    total: optNum(pu?.totalAmount) ?? num(raw.totalAmount),
    priceUpdate: pu ? { added: num(pu.added), gst: num(pu.gst) } : null,
    gatewayOffer: go && num(go.discount) > 0 ? { name: str(go.name), discount: num(go.discount), amountPaid: num(go.amountPaid) } : null,
    net: toNet(raw.net),
    refund: toRefundInfo(raw.refundDetails),
    extras: arr(raw.extraCharges)
      .map((e) => obj(e))
      .filter((e): e is Record<string, unknown> => !!e && !!str(e.id))
      .map((e) => ({
        id: str(e.id),
        amount: num(e.amount),
        reason: str(e.reason) || 'Extra charge',
        statusLabel: str(e.statusLabel),
        payUrl: str(e.payUrl) || null,
        hasReceipt: e.hasReceipt === true,
      })),
    extraTotals: totals ? { extrasPaid: num(totals.extrasPaid), finalAmount: num(totals.finalAmount) } : null,
    emiLabel: emi ? str(payment?.emiPlanLabel) || 'EMI' : null,
  };
}

// ── delivery address ────────────────────────────────────────────────────────

export interface ShippingAddress {
  fullName: string;
  /** House no., street, landmark — one per line, as the website prints them. */
  street: string[];
  cityLine: string;
  postalCode: string;
  phone: string;
  alternatePhone: string;
}

/** The address snapshot stored on the order (never the customer's current address book). */
export function toShippingAddress(v: unknown): ShippingAddress | null {
  const a = obj(v);
  if (!a) return null;
  const landmark = str(a.landmark).trim();
  const street = [str(a.houseNumber), str(a.addressLine1), str(a.addressLine2), landmark ? `Landmark: ${landmark}` : '']
    .map((s) => s.trim())
    .filter(Boolean);
  const cityLine = [str(a.city), str(a.state)].map((s) => s.trim()).filter(Boolean).join(', ');
  const out = {
    fullName: str(a.fullName).trim(),
    street,
    cityLine,
    postalCode: str(a.postalCode).trim(),
    phone: str(a.phone).trim(),
    alternatePhone: str(a.alternatePhone).trim(),
  };
  return out.fullName || street.length || cityLine ? out : null;
}
