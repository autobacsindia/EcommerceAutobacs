import type { InstallerStatus } from '@/components/installerRequests/api';
import type { OrderCollection, RowExtras } from '@/components/payments/extras/OrderCollection';
import type { OrderNet } from '@/components/orders/OrderNetSummary';

/** Shapes returned by /staff/work (Back-end services/teamWorkflowService.js). */

export type WorkQueue = 'procurement' | 'decisions' | 'refunds' | 'deliveries';

/** Courier progress on a parcel in transit (Back-end utils/parcelSteps.js). */
export type ParcelStepStatus = 'picked_up' | 'in_transit' | 'out_for_delivery' | 'delivery_failed';
export const PARCEL_STEP_OPTIONS: { value: ParcelStepStatus; label: string }[] = [
  { value: 'picked_up', label: 'Picked up' },
  { value: 'in_transit', label: 'In transit' },
  { value: 'out_for_delivery', label: 'Out for delivery' },
  { value: 'delivery_failed', label: 'Delivery failed' },
];

export type LineStage =
  | 'stock_check' | 'to_ship' | 'own_stock' | 'payment_pending' | 'with_supplier' | 'customer_decision'
  /** Changed to a dearer product: nothing is bought until the customer pays the difference. */
  | 'customer_payment'
  | 'preorder_wait'
  | 'accounts_approval' | 'shipped' | 'delivered' | 'cancelled'
  /** Sent back by the customer after delivery; the server's stageLabel says whether the refund has gone out. */
  | 'returned';

export type LineAction =
  | 'in_stock' | 'own_stock' | 'ordered' | 'out_of_stock' | 'ship' | 'dispatch_own' | 'wait' | 'refund' | 'approve' | 'reject'
  | 'payment_initiated' | 'payment_undo' | 'stock_undo' | 'decision_undo'
  /** Procurement may split the item across suppliers / change a supplier (Back-end supplierPartsService). */
  | 'supplier_parts'
  /** Marketing head: change the out-of-stock product / settle a change the customer has not paid for (ProductChanges). */
  | 'change_product' | 'settle_change'
  // Accounts (or the admin): a supplier change on this line waits for their review.
  | 'supplier_review'
  /** Split across 2+ suppliers: a paid part can be dispatched on its own (POST /ship with partId). */
  | 'ship_part';

/**
 * One supplier part of an order line (Back-end utils/supplierParts.js partsView).
 * A line never split has at most one, with id "main".
 */
export type SupplierPart = {
  id: string;
  what: string;
  supplierName: string;
  status: 'active' | 'replaced' | 'removed';
  /** Where an active part stands; a replaced/removed part repeats its status. */
  state: 'to_order' | 'payment_pending' | 'ordered' | 'replaced' | 'removed';
  /** 'ordered', but its supplier ships before it is paid. */
  payLater?: boolean;
  paymentRef: string;
  orderedAt: string | null;
  createdAt: string | null;
  createdByName: string;
  replacedAt: string | null;
  replacedByName: string;
  /** The part that took over from this one (supplier changed). */
  replacedWith: string | null;
  replaces: string | null;
  reasonCode: string;
  /** "Supplier refunded — out of stock" (a removed part: the note). */
  reason: string;
  /** Accounts' review of this change (null: made before reviews existed, or not a change). */
  review?: { status: 'pending' | 'approved' | 'rejected'; byName: string; at: string | null; note: string } | null;
  /** Active part of a line shipped part by part (shipByPart): "Part N" on the panel. */
  partNo?: number;
  /** Units of this part still to dispatch (0 once its parcel has gone). */
  unshipped?: number;
  /** This part's parcel (null: not dispatched yet). Edit / deliver it under Parcels. */
  parcel?: {
    id: string; sequence: number; status: 'packed' | 'shipped' | 'delivered' | 'lost';
    courier: string; trackingNumber: string; shippedAt: string | null; deliveredAt: string | null;
  } | null;
};

/** A parcel in transit against its expected delivery date (Back-end utils/parcelEta.js). */
export type EtaState = 'none' | 'upcoming' | 'due_today' | 'overdue';
/** Why a parcel is overdue (Back-end utils/parcelEta.js OVERDUE_REASONS). */
/** The optional photo / PDF on an overdue reason. `url` is the staff-only file route (checks access on every open). */
export type OverdueReasonFile = { name: string; mime: string; size: number; uploadedAt: string | null; url: string };
export type OverdueReasonCode = 'supplier_delay' | 'courier_delay' | 'customer_unreachable' | 'address_issue' | 'other';

export type WorkRow = {
  id: string;
  orderNumber: string;
  createdAt: string;
  /** When the money arrived — the date the list sorts by (null on older rows). */
  paidAt?: string | null;
  enteredAt: string | null;
  /** Pinned by me: on top of page 1 (personal). */
  pinned?: boolean;
  status: string;
  paymentStatus: string;
  totalAmount: number;
  /** A confirmed pre-order; null (or absent) on every other order. */
  preOrder?: {
    bookingId: string; vehicle: string; modifications: string;
    /** Set while the customer can still cancel for a full refund: nobody may buy yet. */
    doNotBuyUntil: string | null;
    balancePaid: boolean; dispatchBy: string | null;
  } | null;
  /** Extra charges on top of the original total (null when none). */
  /** After money sent back (refunds, price corrections): server's figure, null when none. */
  net?: OrderNet | null;
  extras?: RowExtras | null;
  source: 'sales' | 'website';
  soldBy: string;
  customer: { name: string; email: string; phone: string; alternatePhone?: string };
  city: string;
  summary: string | null;
  /** The stage behind `summary` — colours the order's pill like the stage itself. */
  summaryStage?: LineStage | null;
  needs: string[];
  /** "Customer needs an installer" (null when nobody marked it). */
  installer?: InstallerStatus | null;
  /** YYYY-MM-DD GTM agreed with the customer; absent when there is none. */
  handoverDate?: string;
  /** Parcels in transit vs their expected delivery date; null when none is in transit. */
  eta?: {
    overdue: number; dueToday: number; missing: number; earliest: string | null;
    /** Overdue parcels nobody has explained yet. */
    noReason?: number;
    /** The first reason given (the Overdue badge's hover). */
    reason?: { text: string; by: string; at: string | null } | null;
  } | null;
  lines: {
    itemId: string;
    /** Catalogue product — for the "open on the website" link. */
    productId?: string | null;
    variantId?: string | null;
    name: string;
    /** Snapshotted on the order; null when the product had none. Absent from an older server. */
    sku?: string | null;
    variantLabel: string | null;
    quantity: number;
    price: number;
    stage: LineStage | null;
    stageLabel: string | null;
  }[];
};

/**
 * Where the order ships from (Back-end services/shipsFromView.js). `customer` is exactly
 * what the customer reads; supplier names here are for staff only.
 */
export type WorkShipsFrom = {
  /** Compare-and-set token: sent back with a confirm. null: never confirmed. */
  rev: number | null;
  canConfirm: boolean;
  reason: string;
  confirmedAt: string | null;
  confirmedBy: string;
  customer: { confirmed: boolean; from: string; to: string; note: string } | null;
  lines: {
    itemId: string;
    settable: boolean;
    stageLabel: string;
    places: { own: boolean; supplierName: string; confirmedCity: string; suggestedCity: string; label: string }[];
  }[];
};

export type WorkOrder = Omit<WorkRow, 'lines'> & {
  inWorkflow: boolean;
  owesGoodie: boolean;
  shippingAddress: {
    fullName?: string; phone?: string; houseNumber?: string; addressLine1?: string; addressLine2?: string; landmark?: string;
    city?: string; state?: string; postalCode?: string;
  } | null;
  payment: { razorpayPaymentId: string | null; method: string | null } | null;
  lines: (WorkRow['lines'][number] & {
    stock: 'pending' | 'in_stock' | 'own_stock' | 'ordered' | 'out_of_stock' | null;
    supplierName: string;
    /** Procurement marked the supplier payment as started (in-stock items). Status only. */
    paymentInitiatedAt: string | null;
    refundRequestedAt: string | null;
    accountsApprovedAt: string | null;
    unshipped: number;
    actions: LineAction[];
    /** Bought from several suppliers / supplier changed. Absent from an older server. */
    split?: boolean;
    supplierParts?: SupplierPart[];
    /** A split line waiting for some parts to be paid before it can ship ('' when none). */
    partsWaiting?: string;
    /** Bought from 2+ suppliers: each part is dispatched on its own. Absent from an older server. */
    shipByPart?: boolean;
  })[];
  parcels: {
    id: string;
    sequence: number;
    status: 'packed' | 'shipped' | 'delivered' | 'lost';
    courier: string;
    /** The "Delivery partner" code ('' for a courier typed before the dropdown). Absent from an older server. */
    courierCode?: string;
    /** The partner's tracking page (http/https) for the link icon, or null. Absent from an older server. */
    courierUrl?: string | null;
    trackingNumber: string;
    shippedAt: string | null;
    deliveredAt: string | null;
    /** `part`: one supplier's part of a split item ("Part 2 of 2 · Comfort Shackles"). */
    items: { name: string; quantity: number; part?: string }[];
    /** Marked delivered by mistake: operations / admin can put it back in transit. */
    canUndoDelivered?: boolean;
    /** The first proof — the WhatsApp message promises a photo only when there is one. */
    photoUrl: string | null;
    /** Every proof (photos and PDFs), oldest first, each through the staff-only proxy. Absent from an older server. */
    photos?: { id: string; url: string; contentType: string; name: string }[];
    canMarkDelivered: boolean;
    /** Dispatch details can still be corrected (any time while the parcel is in transit). */
    canEdit?: boolean;
    /** Courier progress, newest first (operations adds while in transit). */
    steps?: { status: ParcelStepStatus; label: string; note: string; at: string; by: string }[];
    /** Compare-and-set token: sent back with a new step so a double press adds one. */
    stepCount?: number;
    canAddStep?: boolean;
    /** The team's expected delivery date ('YYYY-MM-DD', India) — never shown to the customer. */
    eta?: { date: string; setBy: string; setAt: string | null } | null;
    /** null when the parcel is not in transit. */
    etaState?: EtaState | null;
    /** Date changes, newest first. */
    etaHistory?: { from: string; to: string; by: string; at: string }[];
    /** Procurement, operations or admin, while in transit. */
    canSetEta?: boolean;
    /** Why it is overdue — only while it is (a new date makes it history). */
    overdueReason?: { code: OverdueReasonCode; label: string; note: string; text: string; by: string; at: string | null; attachment?: OverdueReasonFile | null } | null;
    /** Every reason given, newest first; forDate is the expected date it explained. Each keeps its own file. */
    overdueReasonHistory?: { code: OverdueReasonCode; label: string; note: string; forDate: string; by: string; at: string; attachment?: OverdueReasonFile | null }[];
    /** Procurement, operations or admin, while the parcel is overdue. */
    canExplainOverdue?: boolean;
  }[];
  cancellations: {
    id: string;
    items: { name: string; quantity: number }[];
    reason: string;
    cancelledAt: string | null;
    refundStatus: string | null;
    refundAmount: number | null;
    /** Why the last send failed (shown to the team). */
    refundFailure: string;
    /** Accounts (or admin): this out-of-stock refund can be sent / retried from here. */
    canSendRefund: boolean;
    /** Admin, Accounts, Marketing head: record that the money went back outside the website. */
    canMarkRefunded?: boolean;
    /** Same people: withdraw a refund that was recorded by hand (never one Razorpay reported). */
    canMarkNotRefunded?: boolean;
    /** How a refund recorded by hand was paid. */
    refundPaidBy?: { method: string; reference: string } | null;
  }[];
  history: {
    at: string; by: string; team: string; action: string; item: string; note: string;
    /** Raw action ('stock_in_stock', 'delivered'…) and its line, for the journey tracker. */
    code?: string; itemId?: string | null;
  }[];
  /** null while the feature is switched off; absent from an older server. */
  shipsFrom?: WorkShipsFrom | null;
  canShip: boolean;
  /** Procurement may dispatch "Our Warehouse" items (courier + tracking, no supplier). */
  canDispatchOwn: boolean;
  /** Seller, sales head or admin — shows the "Send to customer" WhatsApp button. */
  canContactCustomer: boolean;
  /** Admin, Accounts or the Marketing head, while a refund is unfinished — shows "Check Razorpay". */
  canCheckRazorpay?: boolean;
  /** Accounts or admin — the customer's saved bank account for refunds / NEFT. */
  canSeeCustomerBank?: boolean;
  /**
   * Accounts or admin: the order's money as it was sold (the order's own saved
   * prices, never the product's current one). null for other teams; absent from an
   * older server.
   */
  money?: OrderMoney | null;
  /** Original + extra charges = total to collect, paid so far, balance due (server figures). */
  collection?: OrderCollection;
  /**
   * Accounts or admin, read-only: how the order started and each later change of
   * who is credited with the sale, oldest first. null when the seller never
   * changed (or for other teams); absent from an older server.
   */
  saleHistory?: SaleHistory | null;
  /** GTM seller, operations or admin, on a paid order that reached the customer. */
  canRaiseReturn?: boolean;
};

/*
  The six stages procurement works through, each with its own colour:
    New Order (orange) → In Stock (yellow) → Payment Pending (red)
    → Ordered From Supplier (dark yellow) → Dispatched (green) → Delivered (dark green)
  Our own warehouse (teal) skips the supplier steps: New Order → Our Warehouse → Dispatched.
  Out-of-stock / refund stages keep their own (pink / purple) so they never
  read as a step of the normal flow.
*/
export const STAGE_TONE: Record<LineStage, string> = {
  stock_check: 'bg-orange-100 text-orange-800 ring-1 ring-orange-300',
  to_ship: 'bg-yellow-100 text-yellow-800 ring-1 ring-yellow-300',
  own_stock: 'bg-teal-100 text-teal-800 ring-1 ring-teal-300',
  payment_pending: 'bg-red-100 text-red-800 ring-1 ring-red-300',
  with_supplier: 'bg-amber-300 text-amber-950 ring-1 ring-amber-500',
  customer_decision: 'bg-pink-100 text-pink-800',
  customer_payment: 'bg-rose-100 text-rose-800',
  preorder_wait: 'bg-sky-100 text-sky-900 ring-1 ring-sky-300',
  accounts_approval: 'bg-purple-100 text-purple-800',
  shipped: 'bg-green-100 text-green-800 ring-1 ring-green-300',
  delivered: 'bg-green-700 text-white',
  cancelled: 'bg-gray-200 text-gray-700',
  returned: 'bg-indigo-100 text-indigo-800 ring-1 ring-indigo-300',
};


/** One line's saved price. `price`/`lineTotal` are null on an old order that never stored one. */
export type OrderMoneyLine = {
  itemId: string;
  quantity: number;
  price: number | null;
  /** GTM: the price before the rep's offer; null when there was none. */
  listPrice: number | null;
  lineTotal: number | null;
  /**
   * The split (refund math, so it matches refunds): this line's share of the
   * order's coupon/points discount, what was paid for it after that, and the GST
   * inside it. null on an older order where any line has no saved price.
   */
  discountShare?: number | null;
  paid?: number | null;
  gst?: number | null;
  /** A price change the customer paid for this line (server figures); null when none. */
  priceChange?: { added: number; total: number; gst: number } | null;
};

export type SaleHistoryChange = {
  at: string;
  /** Who made the change. */
  by: string;
  /** Seller before / after; null = Website order (no salesman). */
  from: string | null;
  to: string | null;
  note: string;
  /** false on entries written before proof was required. */
  proofRequired: boolean;
  files: { id: string; name: string; contentType: string; bytes: number }[];
};

export type SaleHistory = {
  /** "Website order", or "Sales order — Name". */
  startedAs: string;
  changes: SaleHistoryChange[];
};

export type OrderMoney = {
  lines: OrderMoneyLine[];
  /** Sum of the line totals; null when any line has no saved price. */
  itemsTotal: number | null;
  /** Σ each line's `paid`, and the paise it falls short of the goods amount (shares round down). */
  itemsPaid?: number | null;
  rounding?: number | null;
  subtotal: number | null;
  discount: number;
  couponCode: string;
  shipping: number;
  /** GST included in the prices (not added on top). */
  tax: number;
  total: number | null;
  /** A bank/card offer Razorpay applied at payment. */
  gatewayOffer: { name: string; discount: number; amountPaid: number | null } | null;
  /**
   * The order with its price changes in (server figures; null when none): ₹15,000 at
   * checkout + ₹5,000 price change = ₹20,000, GST inside ₹20,000. `total`/`tax` above
   * stay the order's own saved figures.
   */
  priceChange?: {
    originalTotal: number; originalTax: number; priceChange: number; priceChangeGst: number; total: number; tax: number;
  } | null;
};
