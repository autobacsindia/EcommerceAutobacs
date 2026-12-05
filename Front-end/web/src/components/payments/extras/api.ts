import { staffKeys } from '@/hooks/queries/keys';

/** One extra charge as the server shapes it (services/orderExtraChargeService.js). */
export interface ExtraCharge {
  id: string;
  orderId: string;
  orderNumber: string;
  customer: { name: string; city: string };
  salesPerson: string;
  sequence: number;
  amount: number;
  reason: string;
  status: 'awaiting_accounts' | 'approved' | 'paid' | 'rejected' | 'cancelled' | 'voided';
  statusLabel: string;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string;
  decidedAt: string | null;
  decisionNote: string;
  paidVia: 'razorpay' | 'bank_transfer' | 'received_outside' | null;
  paidAt: string | null;
  receiptNo: number | null;
  payUrl: string | null;
  payBy: string | null;
  bankTransferPending: boolean;
  /** Money the customer already paid outside the website (no approval step). */
  received?: {
    on: string; reference: string; orderTotal: number;
    purpose: ReceivedPurpose; purposeLabel: string; gstRate: number; taxable: number; gst: number;
    proof: { id: string; name: string; contentType: string }[];
    /** The product line a price change is for. */
    item?: { lineId: string; name: string } | null;
  } | null;
  /** Edit counter: an edit sends the one it was opened on, so two people can't overwrite each other. */
  rev?: number;
  edited?: { by: string; at: string } | null;
  voided?: { by: string; at: string | null; reason: string } | null;
  refund: {
    status: 'due' | 'processing' | 'completed' | 'failed';
    dueReason: string;
    method: 'razorpay' | 'offline' | null;
    reference: string;
    completedAt: string | null;
    failureReason: string;
    by: string;
  } | null;
  /** What happened to it, oldest first (server shape). */
  history?: { at: string; by: string; action: string; note: string }[];
  can: { edit: boolean; cancel: boolean; decide: boolean; sendLink: boolean; recordBank: boolean; refund: boolean; void?: boolean; editReceived?: boolean; makePriceChange?: boolean };
}

/** What money received outside the website was for. Only product money carries GST and counts in margin + Roav Points. */
export type ReceivedPurpose = 'product' | 'delivery' | 'packing' | 'other';
export const RECEIVED_PURPOSE_OPTIONS: { value: ReceivedPurpose; label: string; hint: string }[] = [
  { value: 'product', label: 'Price change', hint: 'The product\'s price went up and the customer paid the difference. The product shows at the new price. GST 18% is inside the amount. Counts in margin and Roav Points.' },
  { value: 'delivery', label: 'Delivery charge', hint: 'No GST. Not in margin or Roav Points.' },
  { value: 'packing', label: 'Packing charge', hint: 'No GST. Not in margin or Roav Points.' },
  { value: 'other', label: 'Other charge', hint: 'No GST. Not in margin or Roav Points.' },
];

/**
 * Which tab of the Extra charges list holds this charge (mirrors the server's
 * LIST_TABS in services/orderExtraChargeService.js). A refund still owed wins over
 * "Paid": that is the tab where someone has work to do.
 */
export function extraTabOf(extra: Pick<ExtraCharge, 'status' | 'refund'>): 'awaiting_accounts' | 'approved' | 'paid' | 'refund_due' | 'closed' {
  if (extra.refund && ['due', 'failed', 'processing'].includes(extra.refund.status)) return 'refund_due';
  if (extra.status === 'rejected' || extra.status === 'cancelled' || extra.status === 'voided') return 'closed';
  return extra.status;
}

/** The server's sum: the screens never add money themselves. */
export interface ExtraTotals {
  original: number;
  extrasPaid: number;
  extrasRefunded: number;
  extrasRefundDue: number;
  extrasWaiting: number;
  finalAmount: number;
  /** The order's GST: its own snapshot + GST inside product money received outside the website. */
  gst?: { original: number; extras: number; total: number };
}

/** A product line of the order (the price-change form picks one). */
export interface OrderLine { lineId: string; name: string; quantity: number; price: number }
/** One product line at today's price: the order snapshot + kept price changes (server-derived). */
export interface LinePriceChange {
  lineId: string; original: number; added: number; total: number; unitPrice: number;
  changes: { id: string; amount: number; on: string | null; reference: string }[];
}
/** The order with its price changes in (null when there are none). */
export interface PriceUpdate {
  lines: LinePriceChange[]; added: number; taxable: number; gst: number;
  subtotalBeforeTax: number | null; tax: number; totalAmount: number;
}

export interface OrderExtras {
  extras: ExtraCharge[]; totals: ExtraTotals; canAdd: boolean; canRecordReceived?: boolean;
  items?: OrderLine[]; priceChanges?: LinePriceChange[];
}

/** One row of the "Extra payments received" summary (services/extraReceivedService.js). */
export interface ReceivedRow extends ExtraCharge { originalTotal: number; newTotal: number; counted: boolean }
export interface ReceivedTotals { entries: number; orders: number; originalTotal: number; extraReceived: number; extraGst: number; newTotal: number }
export interface ReceivedPage { entries: ReceivedRow[]; nextCursor: string | null; totals: ReceivedTotals | null }

export const extraKeys = {
  all: [...staffKeys.all, 'extra-charges'] as const,
  order: (orderId: string) => [...extraKeys.all, 'order', orderId] as const,
  list: (tab: string) => [...extraKeys.all, 'list', tab] as const,
  received: (from: string, to: string) => [...extraKeys.all, 'received', from, to] as const,
};

export const extraUrl = (id: string, action = '') => `/staff/extra-charges/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;
export const receiptHref = (id: string) => `/api/v1${extraUrl(id, 'receipt')}`;
/** The payment screenshot, streamed by the API after its permission check. */
export const proofHref = (id: string, fileId: string) => `/api/v1${extraUrl(id, `proof/${encodeURIComponent(fileId)}`)}`;

export const EXTRA_TONE: Record<string, string> = {
  'Waiting for Accounts': 'bg-amber-100 text-amber-800',
  Paid: 'bg-green-100 text-green-800',
  Refunded: 'bg-gray-200 text-gray-700',
  'Refund due': 'bg-red-100 text-red-800',
  'Refund failed': 'bg-red-100 text-red-800',
  'Rejected by Accounts': 'bg-red-100 text-red-800',
  Cancelled: 'bg-gray-200 text-gray-700',
  'Received outside the website': 'bg-green-100 text-green-800',
  'Voided — entry was wrong': 'bg-gray-200 text-gray-700',
};
export const toneOf = (label: string) => EXTRA_TONE[label] ?? 'bg-blue-100 text-blue-800';

/** One key per form opened: pressing Save twice makes one extra. */
export const newClientKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
