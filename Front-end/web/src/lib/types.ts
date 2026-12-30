// Define types for our data models

import type { StockStatus } from './stock';
export type { StockStatus } from './stock';

export interface Category {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  parent?: Category | string;
  image?: {
    url: string;
    alt?: string;
  };
  isActive: boolean;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductImage {
  url: string;
  alt?: string;
  isPrimary?: boolean;
  _id?: string;
}

export interface ProductSpecification {
  key: string;
  value: string;
  _id?: string;
}

export interface Product {
  _id: string;
  /** Diwali offer override; absent = Automatic. Display only — the server prices. */
  festivalOfferSetting?: import('@/lib/festival/festivalOffer').FestivalOfferSetting | null;
  /** Per-model Diwali choices; a model with no entry follows festivalOfferSetting. */
  festivalOfferVariantSettings?: import('@/lib/festival/festivalOffer').FestivalVariantSetting[] | null;
  /** Models of a variable product, as public list/detail payloads ship them (subset used by price display). */
  variants?: { _id: string; label?: string; price: number; originalPrice?: number | null; stock?: string }[];
  name: string;
  slug?: string;
  description: string;
  shortDescription?: string;
  price: number;
  originalPrice?: number;
  saleEndsAt?: string | null;
  category?: Category | string;
  categories?: Category[];
  brand?: string;
  images: ProductImage[] | string;
  stock: StockStatus;
  sku?: string;
  specifications?: ProductSpecification[] | string;
  features?: string[] | string;
  isActive: boolean;
  isFeatured: boolean;
  averageRating: number;
  totalReviews: number;
  tags?: string[] | string;
  // Variable-product fields (simple products omit them). Cards show a "From"
  // price range and route to the PDP to pick a model.
  productType?: 'simple' | 'variable' | 'grouped';
  priceMin?: number;
  priceMax?: number;
  createdAt: string;
  updatedAt: string;
  __v?: number;
}

export interface Pagination {
  total?: number;
  pages?: number;
  totalPages?: number;
  totalReviews?: number;
  currentPage?: number;
  hasNext?: boolean;
  hasPrev?: boolean;
  count?: number;
}

export interface ProductsData {
  products: Product[];
  pagination: Pagination;
}

// Review interfaces
export interface ReviewUser {
  id: string;
  name: string;
}

export interface ReviewImage {
  url: string;
  alt?: string;
}

export interface Review {
  id: string;
  user: ReviewUser;
  rating: number;
  title?: string;
  comment: string;
  images?: ReviewImage[];
  isVerifiedPurchase: boolean;
  helpfulCount: number;
  isApproved: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ReviewSummary {
  averageRating: number;
  totalReviews: number;
  ratingDistribution: {
    '5': number;
    '4': number;
    '3': number;
    '2': number;
    '1': number;
  };
}

export interface PaginatedReviews {
  reviews: Review[];
  pagination: Pagination;
}

export interface ReviewProduct {
  id: string;
  name: string;
  /** For the product link; absent on responses that predate it. */
  slug?: string;
  image: ProductImage | null;
}

export interface UserReview {
  id: string;
  product: ReviewProduct | null;
  rating: number;
  title?: string;
  comment: string;
  images?: ReviewImage[];
  isVerifiedPurchase: boolean;
  isApproved: boolean;
  helpfulCount: number;
  createdAt: string;
}

export interface PaginatedUserReviews {
  reviews: UserReview[];
  pagination: Pagination;
  count: number;
}

// User profile interfaces
export interface Address {
  fullName: string;
  phone: string;
  /** House name / flat / building no. — absent on addresses saved before the rule. */
  houseNumber?: string;
  landmark?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
  avatar?: { url?: string };
  addresses: Address[];
  createdAt?: string;
  updatedAt?: string;
}

// Return Request interfaces
export interface ReturnRequestItem {
  /** Absent on a custom item (typed by the salesperson): it is named by `name`. */
  product?: {
    _id: string;
    name: string;
    images?: ProductImage[];
    price?: number;
  } | null;
  name?: string | null;
  /** Which model came back. Snapshotted from the order line at request time. */
  variantId?: string | null;
  /**
   * Display label for that variant. Absent on requests created before it was
   * snapshotted — those carry only `variantId`, so render nothing rather than
   * guessing from the live product.
   */
  variantLabel?: string | null;
  quantity: number;
  reason: string;
  unitPrice?: number;
  /** The order line this came from. Absent on requests raised before 2026-10-30. */
  orderItemId?: string | null;
  /** Who caused the problem — the reason claims it, operations confirms it. */
  fault?: { claimed?: ReturnFault | null; confirmed?: ReturnFault | null; note?: string | null } | null;
}

/** Who caused the problem on a return line: decides what the customer gets back. */
export type ReturnFault = 'ours' | 'customer';

/** An installation (service) line refunded with a return. Amounts in paise. */
export interface ReturnServiceLine {
  orderItemId: string;
  name: string;
  netPaidPaise: number;
  amountPaise: number;
  reductionReason?: string | null;
}

/** A signed, viewable copy of a private return asset (admin detail response). */
export interface ReturnSignedAsset {
  url: string;
  bytes?: number;
  resourceType?: 'video' | 'image' | 'raw';
}

export interface ReturnRequestTimeline {
  status: string;
  note?: string;
  timestamp: string;
  updatedBy?: string;
}

export type ReturnStatus =
  | 'pending' | 'approved' | 'courier_booked' | 'received' | 'refunded' | 'rejected' | 'cancelled';

/** How money was handed back when it did not go through the gateway. */
export type OfflineRefundMethod = 'cash' | 'bank_transfer' | 'upi' | 'cheque' | 'other';

export interface ReturnRefund {
  /** What the customer actually PAID for the returned lines — the refundable base. */
  productValue: number;
  /** Gross list value of those lines, and their share of the order-level discount. */
  listValue?: number;
  discountShare?: number;
  shippingDeduction?: number;
  restockingDeduction?: number;
  /** Our-fault lines: their share of the original delivery charge. */
  shippingShare?: number;
  /** Our-fault returns: installation lines refunded with it. */
  serviceLines?: ReturnServiceLine[];
  /** Customer-reason lines: the real pickup cost deducted, and why. */
  pickupDeduction?: number;
  pickupDeductionReason?: string | null;
  /** GST credit note number accounts typed on the refund. */
  creditNoteNo?: string | null;
  finalAmount?: number;
  /** `offline` = paid back by hand (cash/NEFT/UPI/cheque) and recorded, not sent to Razorpay. */
  method?: 'original_payment' | 'offline';
  offlineMethod?: OfflineRefundMethod;
  /** UTR / cheque / receipt number — the only evidence an offline payout moved. */
  reference?: string;
  paidAt?: string;
  razorpayRefundId?: string;
  status?: 'pending' | 'processing' | 'completed' | 'failed';
  initiatedAt?: string;
  failureReason?: string;
}

/** GET /returns/admin/:id/refund-preview — the operator's decision surface. */
export interface ReturnRefundPreview {
  productValue: number;
  listValue: number;
  discountShare: number;
  couponCode: string | null;
  /** Gateway headroom: Razorpay rejects anything above `maxRefundable` outright. */
  orderTotal: number;
  alreadyRefunded: number;
  maxRefundable: number;
  suggestedRestocking: number;
  shippingDeductionDefault: number | null;
  /** e.g. "Debit Card EMI · ICICI" — present only when the order was paid on EMI. */
  paidBy: string | null;
  /**
   * True when the instrument accepts full refunds only (debit-card EMI: the issuer
   * holds a loan against the whole capture and cannot unwind part of it). The server
   * enforces this with a 422; the UI mirrors it so the operator sees it before typing
   * an amount the gateway would reject.
   */
  fullRefundOnly: boolean;
  note: string;
  /** The server's fault-based breakdown (rupees) for the choices previewed. */
  breakdown?: {
    goodsGross: number;
    goodsNet: number;
    discountShare: number;
    shippingShare: number;
    service: number;
    pickupDeduction: number;
    restocking: number;
    total: number;
  };
  /** What will actually be sent: the breakdown capped at what is left on the order. */
  refundNow?: number;
  lines?: { orderItemId: string | null; product: string | null; quantity: number; reason: string; fault: ReturnFault; net: number; shippingShare: number }[];
  hasOurFault?: boolean;
  hasCustomerFault?: boolean;
  /** The order's installation lines staff may pick, at what the customer paid. */
  serviceLineOptions?: { orderItemId: string; name: string; quantity: number; netPaid: number; alreadyRefunded: boolean }[];
  serviceLines?: { orderItemId: string; name: string; netPaid: number; amount: number }[];
}

export interface ReturnRequest {
  _id: string;
  order: { _id: string; orderNumber?: string; totalAmount?: number; createdAt?: string };
  user: string | { _id?: string; name?: string; email?: string };
  items: ReturnRequestItem[];
  type: 'return';
  /**
   * `admin_offline` = the return happened off-platform and an admin recorded it, so it
   * carries no unboxing video or proof of purchase by design. Don't render the evidence
   * block as "missing" for these.
   */
  origin?: 'customer' | 'admin_offline' | 'staff';
  status: ReturnStatus;
  problemDescription?: string;
  // On the admin DETAIL response these are signed { url } objects; on the list
  // response the private refs are omitted.
  video?: ReturnSignedAsset | null;
  /** A Google Drive / YouTube link, when the unboxing video was too big to upload. */
  videoLink?: string | null;
  proofOfPurchase?: ReturnSignedAsset | null;
  images?: ReturnSignedAsset[];
  shippingBorneBy?: 'roavion' | 'customer';
  /** `bookedAt` is the original handover (preserved across a correction); `correctedAt` is the last edit. */
  courier?: { provider?: string; trackingNumber?: string; bookedAt?: string; correctedAt?: string };
  inspection?: { passed?: boolean | null; notes?: string; at?: string };
  refund?: ReturnRefund;
  adminNotes?: string;
  rejectionReason?: string;
  timeline: ReturnRequestTimeline[];
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedReturnRequests {
  requests: ReturnRequest[];
  pagination: Pagination;
  count: number;
}

/** Admin → Returns: one "Show more" page of GET /returns/admin/all. */
export interface AdminReturnRequestsPage {
  requests: ReturnRequest[];
  nextCursor: string | null;
  sort: 'newest' | 'oldest';
  /** First page only; `capped` means "this many or more". */
  summary?: { count: number; capped: boolean };
  /** The search looked through the newest returns only — add a date to go further back. */
  searchCapped?: boolean;
}

export interface OrderItem {
  /** The order line's own subdocument id — the unambiguous handle for one line. */
  _id?: string;
  /** Set for a line of a variable product; two lines can share a product id. */
  variantId?: string | null;
  /**
   * NULLABLE on imported WooCommerce orders: `Order.items[].product` is only required
   * when `source !== 'woocommerce'`, so legacy lines carry a snapshotted name/price and
   * no catalogue reference at all. Never key a list on it without a fallback.
   */
  product: {
    _id: string;
    name: string;
    images: ProductImage[];
  } | null;
  quantity: number;
  price: number;
  name: string;
  image: string;
  /**
   * Which model of a variable product, snapshotted at purchase. `name` above is the
   * PARENT product's name and often lists every option at once, so this is frequently
   * the only thing that identifies the line. Snapshot only — never re-derive it from
   * the live product's variants.
   */
  variantLabel?: string | null;
}

/**
 * Safe projection of a Payment row, returned by `GET /orders/:id`. The raw Razorpay
 * entity (MDR fee/tax, card id, acquirer data) is stripped server-side and is not
 * available here by design.
 */
export interface OrderPaymentSummary {
  _id: string;
  paymentMethod: string;
  paymentGateway: string;
  methodDetails?: {
    rawMethod?: string;
    cardNetwork?: string;
    cardType?: string;
    cardIssuer?: string;
    cardLast4?: string;
    emi?: {
      kind?: 'credit_card' | 'debit_card' | 'cardless' | 'unknown';
      issuer?: string;
      months?: number;
      ratePercent?: number;
    };
  };
  /** Pre-rendered by the backend, e.g. "Credit Card EMI · HDFC · 6 months @ 14%". */
  emiPlanLabel?: string;
  /**
   * True for debit-card EMI: the issuer holds one loan against the whole capture and
   * cannot unwind part of it, so the order is all-or-nothing. Drives the notice on the
   * return form. Display only — the server enforces it on submit.
   */
  fullRefundOnly?: boolean;
  status: string;
  amount: number;
  currency?: string;
  refundAmount?: number;
  refundedAt?: string;
  /** `pay_...` — appears on the customer's card statement; their bank-dispute reference. */
  gatewayPaymentId?: string;
  createdAt?: string;
}

export interface Order {
  _id: string;
  orderNumber?: string;
  /** The GST invoice Accounts uploaded after dispatch (number + YYYY-MM-DD date), else null. */
  gstInvoice?: { number: string; date: string } | null;
  user: string;
  items: OrderItem[];
  shippingAddress: {
    fullName: string;
    phone: string;
    alternatePhone?: string;
    houseNumber?: string;
    landmark?: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  /**
   * Order detail (`GET /orders/:id`) returns a projected summary; list endpoints
   * still return the bare id. The raw gateway entity is never sent.
   */
  payment: string | OrderPaymentSummary | null;
  subtotal: number;
  shippingCost: number;
  tax: number;
  discount: number;
  totalAmount: number;
  // Fulfillment axis (Phase 2). Legacy values kept in the union so historical
  // orders + existing comparisons stay valid; payment lives in paymentStatus.
  status: 'awaiting_payment' | 'processing' | 'shipped' | 'delivered' | 'returned' | 'cancelled' | 'pending' | 'confirmed' | 'refunded' | 'failed';
  paymentStatus?: 'pending' | 'paid' | 'failed' | 'refunded';
  trackingNumber?: string;
  estimatedDelivery?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedOrders {
  orders: Order[];
  pagination: Pagination;
  count: number;
}

export interface CardDetails {
  brand: string;
  last4: string;
  expiryMonth: number;
  expiryYear: number;
}

export interface PaymentMethod {
  id: string;
  paymentMethod: string;
  paymentGateway: string;
  card?: CardDetails;
  createdAt: string;
}

export interface PaymentMethodsData {
  paymentMethods: PaymentMethod[];
  count: number;
}

/**
 * Returns the canonical slug-based URL for a product page, or `null` if the
 * product has no slug (pre-migration doc).  Components should skip rendering
 * the link entirely when this returns `null` — dead `href="#"` links are bad
 * for accessibility and confuse crawlers.
 *
 * ⚠️  Do NOT fall back to `_id` here — that would expose ObjectId URLs and create
 * duplicate-content issues. The backend issues a 301 redirect for any /:id hit.
 *
 * Usage:
 *   `const url = productUrl(product);  if (!url) return null;`
 *   `const url = productUrl(product, '/products'); // guaranteed string`
 */
export function productUrl(product: { slug?: string | null; _id?: string; id?: string | number }, fallback: string): string;
export function productUrl(product: { slug?: string | null; _id?: string; id?: string | number }): string | null;
export function productUrl(
  product: { slug?: string | null; _id?: string; id?: string | number },
  fallback?: string
): string | null {
  if (product.slug) {
    // Only reject clearly corrupted slugs (starting with - or containing %20)
    const isCorrupted = product.slug.startsWith('-') || 
                        product.slug.includes('%20') || 
                        product.slug.trim() === '';
    
    if (!isCorrupted) {
      return `/products/${product.slug}`;
    }
    
    // Log warning for corrupted slugs
    console.warn(`[productUrl] Corrupted slug detected: "${product.slug}" for product ${product._id || product.id}`);
  }
  
  return fallback ?? null;
}