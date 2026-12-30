/**
 * Shapes of the staff API the app reads — the same endpoints as the RV web staff
 * panel (/team). Typed from the panel's own types (Front-end/web/src/components/
 * staff/{sales,work,leads}) and the backend services that build them. Money is
 * whatever the server sent, in rupees; the app only formats it, never adds,
 * multiplies or discounts anything itself.
 */
import type { CallRow } from '../lib/calls';
import type { LeadCoupon } from '../lib/couponFollowUp';
import type { OverdueCode } from '../lib/overdue';
import type { Resolved } from './resolve';

// ── who is signed in ─────────────────────────────────────────────────────────

/** GET /auth/me `user.staff` (backend services/staffService.js describeStaff). */
export type StaffProfile = {
  team: StaffTeam;
  teamLabel: string;
  isHead: boolean;
  gtmRole?: 'head' | 'lead' | 'executive' | 'support' | null;
  roleLabel?: string | null;
  canSell?: boolean;
};

export type StaffTeam = 'sales' | 'procurement' | 'accounts' | 'marketing' | 'operations' | 'developer' | 'hr';

export type Me = {
  id: string;
  name: string;
  email: string;
  role: 'customer' | 'staff' | 'admin' | string;
  avatar?: string;
  /** A company-owned login (no email of its own): its password is the admin's / head's to change. */
  username?: string | null;
  staff: StaffProfile | null;
};

/**
 * A photo taken in the app, or a photo / PDF chosen from the phone, ready to
 * upload. `name` and `size` are there for a chosen file (src/lib/attachments.ts).
 */
export type Frame = { uri: string; mimeType: string; name?: string; size?: number };

// ── orders ───────────────────────────────────────────────────────────────────

export type LineStage =
  | 'stock_check' | 'to_ship' | 'own_stock' | 'payment_pending' | 'with_supplier' | 'customer_decision' | 'customer_payment' | 'preorder_wait'
  | 'accounts_approval' | 'shipped' | 'delivered' | 'cancelled'
  // Sent back after delivery; the server's label says "refund pending" or "refunded".
  | 'returned';

export type Address = {
  fullName?: string; phone?: string; houseNumber?: string; addressLine1?: string; addressLine2?: string;
  landmark?: string; city?: string; state?: string; postalCode?: string;
};

/** One row of /staff/sales/orders or /staff/orders/paid (salesOrderService listRows). */
export type OrderRow = {
  id: string;
  orderNumber: string;
  createdAt: string;
  paidAt?: string | null;
  pinned?: boolean;
  status: string;
  paymentStatus: string;
  totalAmount: number;
  items: { name: string; variantLabel: string | null; quantity: number; price: number }[];
  customer: { name: string; email: string; phone: string; alternatePhone?: string };
  shippingAddress: Address | null;
  salesPerson: string;
  source?: 'sales' | 'website';
  workflowSummary?: string | null;
  workflowStage?: LineStage | null;
  linkState?: 'active' | 'expired' | null;
  bankTransferPending?: boolean;
  hold?: { until: string | null; note: string } | null;
  /** "Ship before payment": `due` while the customer has still to pay. null on an ordinary order. */
  payLater?: { due?: boolean } | null;
  /** B2B / B2C: accounts' check on a sales-panel order, else what the order was bought as. */
  salesType?: { type: 'b2b' | 'b2c'; label?: string } | null;
  buyerType?: 'b2b' | 'b2c' | null;
  /** The customer needs an installer: where Operations' search is up to. */
  installer?: 'needed' | 'found' | 'done' | null;
};

export type ListSummary = {
  count: number; total: number | null; capped: boolean;
  /** Pay-later orders in the count; what they owe is never part of `total`. */
  notPaid?: { count: number; total: number | null };
};
export type OrderPage = { orders: OrderRow[]; nextCursor: string | null; scope?: 'mine' | 'team'; summary?: ListSummary };

/** One dispatch proof of a parcel (photo or PDF). */
export type ParcelProof = { id: string; url: string; contentType: string; name: string };

export type ParcelStep = { status: string; label: string; note: string; at: string; by: string };

export type WorkShipsFrom = {
  /** Sent back with a confirm; the server refuses if someone else confirmed since. null: never confirmed. */
  rev: number | null;
  canConfirm: boolean;
  confirmedAt: string | null;
  confirmedBy: string;
  customer: { from: string; to: string } | null;
  lines: { itemId: string; settable: boolean; places: { own: boolean; supplierName: string; confirmedCity: string; suggestedCity: string }[] }[];
};
export type ShipsFromBody = { rev: number | null; places: { itemId: string; city: string; own?: true; supplierName?: string }[] };

/** One item's saved price. Accounts and the admin only. */
export type WorkMoneyLine = {
  itemId: string; quantity: number; price: number | null; listPrice: number | null; lineTotal: number | null;
  discountShare?: number | null; paid?: number | null;
  /** GST inside the price. */
  gst?: number | null;
  priceChange?: { added: number; total: number; gst: number } | null;
};
/** The order's own saved totals (server moneyOf). null amounts: an older order that saved no price. */
export type WorkMoney = {
  lines: WorkMoneyLine[];
  itemsTotal: number | null; itemsPaid?: number | null; rounding?: number | null;
  subtotal: number | null; discount: number; couponCode: string; shipping: number; tax: number; total: number | null;
  priceChange?: { priceChange: number; total: number; tax: number } | null;
  gatewayOffer?: { name: string; discount: number; amountPaid: number | null } | null;
};
export type NetCorrection = { id: string; amount: number; reasonLabel: string; paid: boolean; paidAt: string | null };
/** What the order came to after money was sent back. null on an ordinary order. */
export type OrderNet = {
  corrections: number; correctionsOwed: number; refunded: number; sentBack: number; finalAmount: number; fullyRefunded: boolean;
  lines: { lineId: string; name: string; corrections: NetCorrection[] }[];
  feeCorrections?: NetCorrection[];
};
/** Order + extra charges = total to collect, and what is still due. */
export type WorkCollection = OrderCollection & { priceChange?: number; orderTotalNow?: number; otherExtrasAdded?: number };
export type StaffFile = { id: string; name: string; contentType: string };
/** Who was credited with the sale, and each change. Accounts and the admin only. */
export type SaleHistory = {
  startedAs: string;
  changes: { at: string; by: string; from: string | null; to: string | null; note: string; proofRequired: boolean; files: StaffFile[] }[];
};
export type OverdueFile = { name: string; mime: string; size: number; url: string };
type ProductSide = { name: string; quantity: number };
/** GET /staff/orders/:id/product-changes. */
export type ProductChange = {
  id: string; lineId?: string; from: ProductSide; to: ProductSide; by: string; at: string;
  agreement: { howLabel: string; at: string; note: string; proof: StaffFile[] };
  /** null for teams that see no selling prices. */
  money: { old: number; new: number; difference: number; settlement: string } | null;
  moneyStatus: string; absorbReason: string; waitingForPayment: boolean;
  undone: { by: string; at: string; reason: string } | null;
  /** The customer has not paid the difference: give it at the old price, or take the change back. */
  canSettle?: boolean;
};
export type ChangeableLine = { lineId: string; name: string; quantity: number };
export type ProductChanges = {
  changes: ProductChange[]; invoiceNeedsReplacing: boolean;
  /** Out-of-stock lines this person may change to another product now (the server's list). */
  changeable: ChangeableLine[];
  agreementChannels: { value: string; label: string }[];
};

/** GET /staff/work/orders/:id (teamWorkflowService getOrder) — the parts the app shows. */
export type WorkOrder = {
  id: string;
  orderNumber: string;
  createdAt: string;
  paidAt?: string | null;
  status: string;
  paymentStatus: string;
  totalAmount: number;
  source: 'sales' | 'website';
  soldBy: string;
  customer: { name: string; email: string; phone: string; alternatePhone?: string };
  city: string;
  summary: string | null;
  summaryStage?: LineStage | null;
  shippingAddress: Address | null;
  lines: {
    itemId: string;
    name: string;
    sku?: string | null;
    variantLabel: string | null;
    quantity: number;
    price: number;
    stage: LineStage | null;
    stageLabel: string | null;
    supplierName?: string;
    /** What the server lets this person do to the line now (stock check, customer decision, ship…). */
    actions?: string[];
    /** Quantity not in a parcel yet (the dispatch forms offer only these). */
    unshipped?: number;
    /** Bought from several suppliers and some parts are still unpaid: it ships once all are (server text). */
    partsWaiting?: string;
    /** Bought from several suppliers / the supplier was changed (supplierPartsService). */
    split?: boolean;
    supplierParts?: SupplierPart[];
    /** Two or more suppliers: each part is dispatched on its own (action 'ship_part'). */
    shipByPart?: boolean;
  }[];
  parcels: {
    id: string;
    sequence: number;
    status: 'packed' | 'shipped' | 'delivered' | 'lost';
    courier: string;
    /** The delivery partner's code (GET /orders/tracking/carriers); absent on older parcels. */
    courierCode?: string;
    courierUrl?: string | null;
    trackingNumber: string;
    shippedAt: string | null;
    deliveredAt: string | null;
    items: { name: string; quantity: number; part?: string }[];
    steps?: ParcelStep[];
    eta?: { date: string; setBy: string; setAt: string | null } | null;
    etaState?: 'none' | 'upcoming' | 'due_today' | 'overdue' | null;
    /** How many tracking steps the server holds — sent back with a new step so a stale screen is refused. */
    stepCount?: number;
    /** Why it is past its date (the server's words), and every reason given, newest first. */
    overdueReason?: { code: OverdueCode; label: string; note: string; text: string; by: string; at: string | null; attachment?: OverdueFile | null } | null;
    overdueReasonHistory?: { label: string; note: string; by: string; at: string; forDate?: string | null; attachment?: OverdueFile | null }[];
    canExplainOverdue?: boolean;
    /** What the server lets this person do to the parcel right now (operations / procurement). */
    canAddStep?: boolean;
    canSetEta?: boolean;
    canMarkDelivered?: boolean;
    /** Operations: marked delivered by mistake. */
    canUndoDelivered?: boolean;
    /** Dispatch details (partner, tracking, photos) may still be corrected (procurement, in transit). */
    canEdit?: boolean;
    /** The first proof (older servers send only this). */
    photoUrl?: string | null;
    /** Every dispatch proof, oldest first, through the staff-only proxy (Bearer header needed). */
    photos?: ParcelProof[];
  }[];
  /** A GTM seller, operations or the admin may raise a return on this order (something was delivered). */
  canRaiseReturn?: boolean;
  /** Procurement (or admin) may ship items from the supplier with a proof photo. */
  /** The city the customer reads. Absent while the feature is switched off on the server. */
  shipsFrom?: WorkShipsFrom | null;
  canShip?: boolean;
  /** Procurement (or admin) may dispatch "Our warehouse" items (partner + tracking). */
  canDispatchOwn?: boolean;
  /** Seller, sales head or admin: the "Send to customer" WhatsApp button. */
  canContactCustomer?: boolean;
  /** A free gift is owed on this order (it rides in our own warehouse box). */
  owesGoodie?: boolean;
  history: { at: string; by: string; team: string; action: string; item: string; note: string }[];
  /** Money, to look at: absent or null for teams that do not see it. */
  money?: WorkMoney | null;
  net?: OrderNet | null;
  collection?: WorkCollection | null;
  payment?: { razorpayPaymentId: string | null } | null;
  saleHistory?: SaleHistory | null;
  /** Out-of-stock cancellations and their refunds (the server's amounts; `canSendRefund`: accounts / admin may send or retry). */
  cancellations?: OrderCancellation[];
  /** Accounts / admin, while a refund is still open: ask Razorpay what it already sent back. */
  canCheckRazorpay?: boolean;
  /** Accounts / admin: the customer's saved bank account, for refunds and NEFT. */
  canSeeCustomerBank?: boolean;
};

/** One supplier part of an order line (backend utils/supplierParts.js partsView). A line never split has at most one. */
export type SupplierPart = {
  id: string;
  what: string;
  supplierName: string;
  status: 'active' | 'replaced' | 'removed';
  state: 'to_order' | 'payment_pending' | 'ordered' | 'replaced' | 'removed';
  replacedAt?: string | null;
  replacedByName?: string;
  /** The part that took over from this one (supplier changed). */
  replacedWith?: string | null;
  reason?: string;
  /** Accounts' review of this change (null: not a change, or made before reviews existed). */
  review?: { status: 'pending' | 'approved' | 'rejected'; byName: string; at: string | null; note: string } | null;
  paymentRef?: string;
  /** Active part of a line shipped part by part: "Part N". */
  partNo?: number;
  /** Units of this part still to dispatch (0 once its parcel has gone). */
  unshipped?: number;
  /** This part's parcel (null: not dispatched yet). */
  parcel?: { id: string; sequence: number; status: 'packed' | 'shipped' | 'delivered' | 'lost'; courier: string; trackingNumber: string } | null;
};

export type OrderCancellation = {
  id: string;
  items: { name: string; quantity: number }[];
  reason: string;
  cancelledAt: string | null;
  refundStatus: string | null;
  refundAmount: number | null;
  /** Why the last send failed (the server's words). */
  refundFailure: string;
  canSendRefund: boolean;
  /** Admin, accounts, marketing head: set the status by hand while the money is still owed. */
  canMarkRefunded?: boolean;
  canMarkNotRefunded?: boolean;
  /** Recorded as paid outside the website. */
  refundPaidBy?: { method: string; reference: string } | null;
};

/** GET /staff/sales/orders/:id — an order still being sold (unpaid, on hold). */
export type SalesOrder = OrderRow & {
  quotation?: { id: string; number: string } | null;
  paymentLinkUrl?: string | null;
  /** 'parts': a quotation-first order, paid through payment links the seller requests. */
  paymentFlow?: 'link' | 'parts';
  /** The server's payment figures: what is paid, what a link covers, what no link covers yet. */
  payment?: PaymentSummary;
  /** Original + extra charges = total to collect, paid, balance — every figure the server's. */
  collection?: OrderCollection | null;
  offlinePayment?: { method: 'bank_transfer'; reference: string; confirmedBy: string } | null;
  /** Bank / GPay QR / other details the customer was given (lib/deal payDetailsFields → POST …/pay-details). */
  payDetails?: PayDetails | null;
};

/** One payment link of an order (salesPaymentService). `url` only while it can be paid. */
export type PaymentPart = {
  id: string; n: number; amount: number; status: 'pending' | 'paid' | 'expired' | 'cancelled';
  url: string | null; expiresAt: string | null; paidAt: string | null;
};
export type PaymentSummary = { parts: PaymentPart[]; amountPaid: number; amountRequested: number; amountToRequest: number };
export type PayDetails = {
  method: 'bank' | 'upi_qr' | 'other';
  bank: { accountName: string; accountNumber: string; ifsc: string; bankName: string } | null;
  upiId: string; hasQr: boolean; note: string; setBy: string; setAt: string | null;
};
export type OrderCollection = {
  orderTotal: number; extrasAdded: number; totalToCollect: number; paidSoFar: number; balanceDue: number;
};

// ── leads ────────────────────────────────────────────────────────────────────

export type FollowUpStatus = 'responded' | 'whatsapp' | 'converted' | 'no_response' | 'not_interested' | 'other';
export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'won' | 'lost' | string;

/** One website lead (teamLeadService rowOf). `contact` only for people who may see it. */
export type WebsiteLead = {
  id: string;
  name: string;
  status: LeadStatus;
  source: string | null;
  detail: {
    total: number | null; itemCount: number | null; productName: string | null;
    makeModel: string | null; city: string | null; orderNumber: string | null;
    items?: { name: string | null; variantLabel: string | null; quantity: number | null; removed: boolean }[] | null;
    /** An Instagram lead: their handle and the words they commented. Absent from an older server. */
    instagram?: { username: string | null; keywords: string[] } | null;
  };
  followUpStatus?: { status: FollowUpStatus; label: string; at: string | null } | null;
  hasPurchased: boolean;
  returning: boolean;
  createdAt: string;
  lastUpdateAt: string | null;
  followingUp: { repId: string; name: string; at: string | null; mine: boolean } | null;
  quietDays: number;
  /** When the next follow-up is due. Absent from an older server. */
  nextFollowUp?: { at: string; overdue: boolean } | null;
  contact: { phone: string | null; email: string | null; name?: string } | null;
  /** The coupon they hold, and whether they replied STOP on WhatsApp. Both absent from an older server. */
  coupon?: LeadCoupon | null;
  noMessages?: boolean;
  /** Closed by the team; null while open. Both absent from an older server. */
  resolved?: Resolved | null;
  canResolve?: boolean;
};

export type LeadHistoryLine = {
  id?: string;
  type: string;
  label: string;
  at: string;
  who: string | null;
  notes: string;
  followUpStatus?: FollowUpStatus | null;
  nextAt?: string | null;
  late?: boolean;
};

/** The lead's Instagram chat, for people who can open chats. */
export type LeadInstagramChat = {
  id: string; needsHuman: boolean; lastMessageAt: string; replyUntil: string | null;
  preview: { text: string; dir: string; type: string } | null;
};
/** The lead's WhatsApp chat with us, for people who can open chats. */
export type LeadWhatsAppChat = {
  phone: string; needsHuman: boolean; lastMessageAt: string;
  preview: { dir: 'in' | 'out'; text: string; type: string } | null;
};
/** Calls from this phone to the business number, and its latest orders. Null for people who cannot see calls. */
export type LeadPhoneHistory = {
  calls: CallRow[];
  orders: { id: string; ref: string; status: string; total: number | null; createdAt: string }[];
};
export type WebsiteLeadDetail = WebsiteLead & {
  history: LeadHistoryLine[]; instagramChat?: LeadInstagramChat | null; whatsapp?: LeadWhatsAppChat | null; phone?: LeadPhoneHistory | null;
};
export type LeadYou = { canFollowUp: boolean; canReassign: boolean; repId: string | null };
export type WebsiteLeadPage = { leads: WebsiteLead[]; nextCursor: string | null; you: LeadYou };

/** One Meta (Facebook) lead (metaLeadService rowOf). */
export type MetaLead = {
  id: string;
  tab: string;
  leadDate: string | null;
  /** What the sheet says when it is not a date we can read. */
  dateRaw: string;
  /** False: the sheet gave a day only. */
  dateHasTime?: boolean;
  name: string;
  phone: string;
  email: string;
  contactHidden: boolean;
  product: string;
  campaign: string;
  status: string;
  followingUp: { userId: string; name: string; at: string | null; mine: boolean } | null;
  followUpStatus: { status: FollowUpStatus; label: string; at: string | null } | null;
  quietDays: number;
  nextFollowUp: { at: string; overdue: boolean; overdueMinutes: number; dueSoon: boolean; lateReasonNeeded: boolean } | null;
  /** Closed by the team; null while open. Both absent from an older server. */
  resolved?: Resolved | null;
  canResolve?: boolean;
  // Below: absent from an older server.
  rowNumber?: number | null;
  removedFromSheet?: boolean;
  /** How many times the next follow-up was moved. */
  reschedules?: number;
  lateReason?: { text: string; forDeadline: string | null } | null;
  explanation?: MetaLeadExplanation | null;
  /** Panel to Google Sheet: waiting to be written, or the row was not found there. */
  sheet?: { waiting: boolean; problem: 'not_in_sheet' | 'ambiguous' | null };
  /** The same person on other sheet tabs, and whether they are a website lead too. */
  others?: { tab: string; product: string; followingUp: string | null }[];
  inWebsiteLeads?: boolean;
};
/** A head's question about a lead, and the answer. `canAnswer`: this person is the one asked. */
export type MetaLeadExplanation = {
  question: string; askedBy: string; askedAt: string;
  answer: string; answeredAt: string | null; open: boolean; canAnswer: boolean;
};
/** The sheet: when it was last read, and what is wrong with it. `writeBack` = our changes going back to it. */
export type MetaLeadSync = {
  lastSuccessAt: string | null; connected: boolean; stale: boolean; columnsMoved: string[]; skippedTabs: string[];
  writeBack?: { pending: number; notInSheet: number; lastSuccessAt: string | null; error: string | null; robotEmail: string | null };
};
/** GET /staff/meta-leads/activity: who did what, what is late, and every reason given. */
export type MetaLeadActivityPerson = {
  userId: string | null; name: string; holding: number; overdue: number; dueToday: number; openExplanations: number;
  taken: number; followUps: number; onTime: number; late: number; rescheduled: number;
  avgMinutesToFirst: number | null; onTimeRate: number | null;
};
export type MetaLeadActivity = {
  days: number; from: string;
  people: MetaLeadActivityPerson[];
  overdue: { id: string; name: string; product: string; tab: string; followingUp: string; dueAt: string; overdueMinutes: number; lateReason: string; explanationOpen: boolean }[];
  reasons: { leadId: string; tab: string; product: string; type: string; label: string; who: string; at: string; text: string }[];
};
export type MetaLeadDetail = MetaLead & {
  history: LeadHistoryLine[];
  /** Details edits, newest first. */
  edits?: { at: string; who: string; changes: { field: string; from: string; to: string }[] }[];
  /** Sent back with an edit; the server refuses if someone else saved since. */
  revision?: number;
  salesPerson?: string; followUp1?: string; followUp2?: string;
  /** The sheet's other columns, by their real names. */
  extras?: { label: string; value: string; readOnly: boolean }[];
};
export type LeadPerson = { userId: string; name: string };
export type LeadContact = { name: string; phone: string; email: string };
export type MetaLeadYou = { userId: string; canEdit: boolean; canFollowUp: boolean; canManage: boolean; canReview: boolean };
/** `tabs`: the sheet's tab names (the server's tabChoices), for the Tab filter. */
export type MetaLeadPage = { leads: MetaLead[]; nextCursor: string | null; you: MetaLeadYou; tabs?: { name: string; rows: number }[]; sync?: MetaLeadSync };

/** What the server answers to a lead write (200, or 409 carrying the lead as it is now). */
export type LeadWrite<L> = { outcome: string; lead: L; warning?: string };
