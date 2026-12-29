/**
 * Sign-in, the signed-in customer, and their orders.
 *
 * Login, sign-up and Google sign-in answer with a token pair, which the app
 * keeps in secure storage (see ./client.ts and ../auth/session.ts).
 */
import { api, getRefreshToken, resetGuestSession, setSession } from './client';
import { readTokenPair } from '../auth/session';
import { meFailureOutcome } from '../account/sessionCache';
import type { OrderMomentData } from '../orders/momentCopy';
import { parseMoment } from '../orders/momentParse';
import { parseShipsFrom, type ShipsFromInfo } from '../orders/shipsFromInfo';
import { customerOrderRef } from '../orders/orderRef';
import { toParcelsView, type ParcelsView } from '../orders/parcels';
import { readAccountType, type AccountType, type BusinessDetails } from '../account/accountTypeRules';
import { toOrderMoney, toShippingAddress, type OrderMoney, type ShippingAddress } from '../orders/orderMoney';
import { isBusinessBuyer, toBuyer, type Buyer } from '../orders/buyer';
import { toHistory, type HistoryRow } from '../orders/history';
import { toProgress, type OrderProgress } from '../orders/tracker';
import { parcelBadge } from '../orders/orderSearch';
import { ratingBody, toRatingState, type ServiceRatingState } from '../orders/serviceRating';

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: 'customer' | 'staff' | 'admin';
  isVerified?: boolean;
  /** Signed in with Apple at least once: "Delete my account" asks Apple again to revoke its grant. */
  appleLinked?: boolean;
  /**
   * Business (B2B) account: the server charges these customers no website offers,
   * so the app shows them no offer prices either.
   */
  business?: boolean;
  /** Profile photo URL; '' when none. */
  avatar?: string;
  /** Business (B2B) or personal account. Absent = not known yet (a sign-in answer does not carry it). */
  accountType?: AccountType;
  /** A new account the server wants asked "business or personal?" once. */
  accountTypePending?: boolean;
  /** The company details a business account carries. */
  company?: BusinessDetails | null;
}

interface AuthResponse {
  user?: {
    _id?: string; id?: string; name?: string; email?: string; phone?: string; role?: string; isVerified?: boolean; appleLinked?: boolean;
    avatar?: string | { url?: string }; accountType?: string; accountTypePending?: boolean; business?: unknown;
  };
  accessToken?: string;
  token?: string;
}

const toCustomer = (u: AuthResponse['user']): Customer => ({
  id: String(u?._id ?? u?.id ?? ''),
  name: u?.name ?? '',
  email: u?.email ?? '',
  phone: u?.phone,
  role: (u?.role as Customer['role']) ?? 'customer',
  isVerified: u?.isVerified,
  appleLinked: u?.appleLinked === true,
  business: u?.accountType === 'enterprise',
  avatar: typeof u?.avatar === 'string' ? u.avatar : u?.avatar?.url ?? '',
  ...readAccountType(u),
});

async function keepToken(res: AuthResponse) {
  const pair = readTokenPair(res);
  if (pair) await setSession(pair);
}

/** Finish "Continue with Google": swap the one-time code + secret for a session. */
export async function loginWithGoogle(code: string, verifier: string): Promise<Customer> {
  const res = await api.post<AuthResponse>('/auth/google/app/exchange', { code, verifier });
  const pair = readTokenPair(res);
  const customer = toCustomer(res.user);
  // No token pair means no session: never show someone as signed in on a half answer.
  if (!pair || !customer.id) throw new Error('Google sign-in did not finish. Please try again.');
  await setSession(pair);
  return customer;
}

/** Finish "Sign in with Apple": the server checks Apple's token and opens a session. */
export async function loginWithApple(input: {
  identityToken: string;
  nonce: string;
  fullName?: { givenName?: string; familyName?: string };
}): Promise<Customer> {
  const res = await api.post<AuthResponse>('/auth/apple/app', input);
  const pair = readTokenPair(res);
  const customer = toCustomer(res.user);
  if (!pair || !customer.id) throw new Error('Apple sign-in did not finish. Please try again.');
  await setSession(pair);
  return customer;
}

export async function login(email: string, password: string): Promise<Customer> {
  const res = await api.post<AuthResponse>('/auth/login', { email: email.trim().toLowerCase(), password });
  await keepToken(res);
  return toCustomer(res.user);
}

export async function register(name: string, email: string, password: string, phone?: string, accountType?: Record<string, unknown>): Promise<Customer> {
  const res = await api.post<AuthResponse>('/auth/register', {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
    ...(phone ? { phone: phone.trim() } : {}),
    // Personal or business (toAccountTypePayload); the server checks the GSTIN before it creates anything.
    ...(accountType ?? {}),
  });
  await keepToken(res);
  return toCustomer(res.user);
}

/**
 * Who am I? `null` when the server says nobody is signed in (401/403);
 * `'unknown'` when it could not be asked (offline, timeout, server error) —
 * that says nothing about the session, so the caller keeps what it knew.
 */
export async function fetchMe(signal?: AbortSignal): Promise<Customer | null | 'unknown'> {
  try {
    const res = await api.get<AuthResponse>('/auth/me', signal);
    const customer = toCustomer(res.user);
    return customer.id ? customer : null;
  } catch (err) {
    return meFailureOutcome(err as { status?: number }) === 'signed-out' ? null : 'unknown';
  }
}

export async function logout(): Promise<void> {
  try {
    // Hand the refresh token back so the server ends this session for good.
    const refreshToken = await getRefreshToken();
    await api.post('/auth/logout', refreshToken ? { refreshToken } : {});
  } catch {
    // Signing out locally must succeed even if the call fails.
  }
  await setSession(null);
  // A fresh guest id, so the next person on this phone starts with an empty cart.
  await resetGuestSession();
}

/** Can this account be deleted now? (GET /auth/me/deletion) */
export interface DeletionPreview {
  canDelete: boolean;
  blocker: { code: string; message: string } | null;
  loyaltyPointsLost: number;
}

export async function fetchDeletionPreview(): Promise<DeletionPreview> {
  const res = await api.get<Partial<DeletionPreview>>('/auth/me/deletion');
  return {
    canDelete: res.canDelete === true,
    blocker: res.blocker ?? null,
    loyaltyPointsLost: typeof res.loyaltyPointsLost === 'number' ? res.loyaltyPointsLost : 0,
  };
}

/**
 * Delete the signed-in account for good. Orders stay on record (the law needs
 * them) but no longer carry the customer's details. Then the phone forgets the
 * session, like signing out.
 */
export async function deleteMyAccount(appleAuthorizationCode?: string | null): Promise<void> {
  await api.post('/auth/me/delete', {
    confirm: 'DELETE',
    ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}),
  });
  await setSession(null);
  await resetGuestSession();
}

export async function requestPasswordReset(email: string): Promise<void> {
  await api.post('/auth/forgot-password', { email: email.trim().toLowerCase() });
}

// ── orders ───────────────────────────────────────────────────────────────────

export interface OrderLine {
  name: string;
  quantity: number;
  price: number;
  image: string;
  /** For "Buy again". null when the product has since been removed from the shop. */
  productId: string | null;
  /** The exact option that was bought (the server needs it to re-add the line). */
  variantId: string | null;
  /** The order line's own id (a return names the line, not just the product). */
  itemId: string | null;
  /** A service line such as installation: never returned on its own. */
  custom: boolean;
}

export interface Order {
  id: string;
  code: string;
  status: string;
  paymentStatus: string;
  /** The server's total, with any price change paid after ordering. */
  total: number;
  placedAt: string;
  items: OrderLine[];
  /** Placed as a business purchase. */
  business: boolean;
  /** Some lines were cancelled but the order goes on. */
  partCancelled: boolean;
  /** e.g. "1 of 2 parcels delivered"; '' for one parcel or none. */
  parcelLabel: string;
}

interface RawOrder {
  _id: string;
  wpId?: number;
  status?: string;
  paymentStatus?: string;
  totalAmount?: number;
  totalNow?: number | null;
  createdAt?: string;
  buyer?: unknown;
  cancellations?: { lines?: { itemId?: string; quantity?: number }[] }[];
  shipments?: { status?: string; deliveredAt?: string | null; lines?: { itemId?: string; quantity?: number }[] }[];
  items?: { _id?: string; custom?: boolean; name?: string; quantity?: number; price?: number; image?: string; variantId?: string | null;
    product?: { _id?: string | null; images?: { url?: string; isPrimary?: boolean }[] } | string | null }[];
}

/**
 * The same "AB-1A2B3C4D" ID the emails, WhatsApp and the website show. Old
 * WooCommerce orders keep their number ("#1234") only if the id is not usable.
 */
const orderCode = (o: RawOrder) => customerOrderRef(o._id) || (o.wpId ? `#${o.wpId}` : '');

const toOrder = (o: RawOrder): Order => ({
  id: o._id,
  code: orderCode(o),
  status: o.status ?? 'processing',
  paymentStatus: o.paymentStatus ?? 'pending',
  total: o.totalNow ?? o.totalAmount ?? 0,
  placedAt: o.createdAt ?? '',
  business: isBusinessBuyer(o.buyer),
  partCancelled: (o.cancellations ?? []).length > 0 && (o.status ?? '').toLowerCase() !== 'cancelled',
  parcelLabel: parcelBadge(o.shipments ?? []),
  items: (o.items ?? []).map((i) => {
    const product = typeof i.product === 'object' && i.product ? i.product : null;
    return {
      name: i.name ?? 'Item',
      quantity: i.quantity ?? 1,
      price: i.price ?? 0,
      image: i.image || (product?.images?.find((x) => x.isPrimary) ?? product?.images?.[0])?.url || '',
      // A product removed from the shop comes back as a stub with no id: not re-buyable.
      productId: product?._id ? String(product._id) : null,
      variantId: i.variantId ?? null,
      itemId: i._id ? String(i._id) : null,
      custom: i.custom === true,
    };
  }),
});

/** Orders per "My orders" page. */
export const ORDERS_PAGE_SIZE = 30;

/** One page of the customer's orders, newest first, and whether more exist. */
export async function fetchOrders(page = 1, signal?: AbortSignal): Promise<{ orders: Order[]; hasNext?: boolean }> {
  const res = await api.get<{ orders?: RawOrder[]; pagination?: { hasNext?: boolean } }>(
    `/orders?limit=${ORDERS_PAGE_SIZE}&page=${page}`,
    signal,
  );
  return { orders: (res.orders ?? []).map(toOrder), hasNext: res.pagination?.hasNext };
}

/** One order, plus the server-chosen picture for its latest update. */
export interface OrderDetail extends Order {
  /** null when the server sent none (or one this app version doesn't know). */
  moment: OrderMomentData | null;
  /** Ships from / to, city only (server's words); null while switched off. */
  shipsFrom: ShipsFromInfo | null;
  /** Placed, preparing, packed, shipped, delivered (server); null when cancelled, returned or unpaid. */
  progress: OrderProgress | null;
  /** Every status change, oldest first. */
  history: HistoryRow[];
  /** Company, GSTIN and billing address on a business order. */
  buyer: Buyer | null;
  /** At least one parcel is with the courier (server `progress.parcels.shipped`). */
  shipped: boolean;
  /** The GST invoice Accounts uploaded after dispatch (number + YYYY-MM-DD), else null. */
  gstInvoice: { number: string; date: string } | null;
  /** Order-level delivery date (orders sent as one parcel). */
  deliveredAt: string | null;
  /** The parcels, when the order was sent in more than one. Drives each line's return window. */
  shipments: { status: string; deliveredAt: string | null; lines: { itemId: string; quantity: number }[] }[];
  /** Debit-card EMI: the bank refunds all or nothing, so every item must come back. */
  fullRefundOnly: boolean;
  /** e.g. "Debit Card EMI · HDFC", to name that constraint. */
  paidByLabel: string | null;
  /** The order's own tracking fields (orders from before parcels were recorded one by one). */
  tracking: { trackingNumber: string; courier: string; trackingUrl: string; estimatedDelivery: string };
  /** The price breakdown, refunds and extra charges — the server's numbers only. */
  money: OrderMoney;
  /** The delivery address stored on the order. */
  shippingAddress: ShippingAddress | null;
  /** Set once an unpaid checkout can no longer be paid (server refuses create-order). */
  holdsReleasedAt: string | null;
  /** The payment record's method + status ("Retry payment" rules), or null. */
  payment: { method: string; status: string } | null;
  /** Units cancelled per line (part-cancelled orders). */
  cancellations: { lines: { itemId: string; quantity: number }[] }[];
}

type RawOrderDetail = RawOrder & {
  moment?: unknown;
  shipsFrom?: unknown;
  progress?: { parcels?: { shipped?: number } };
  statusHistory?: unknown;
  gstInvoice?: { number?: string; date?: string } | null;
  deliveredAt?: string | null;
  fulfillmentMetrics?: { deliveredAt?: string | null };
  payment?: { fullRefundOnly?: boolean; emiPlanLabel?: string; paymentMethod?: string; status?: string } | string | null;
  holdsReleasedAt?: string | null;
  shippingAddress?: unknown;
  trackingNumber?: string | null;
  carrier?: { name?: string; trackingUrl?: string } | null;
  estimatedDelivery?: string | null;
};

export async function fetchOrder(id: string, signal?: AbortSignal): Promise<OrderDetail> {
  const res = await api.get<{ order?: RawOrderDetail } & RawOrderDetail>(`/orders/${encodeURIComponent(id)}`, signal);
  const raw = (res.order ?? res) as RawOrderDetail;
  return {
    ...toOrder(raw),
    moment: parseMoment(raw.moment),
    shipsFrom: parseShipsFrom(raw.shipsFrom),
    progress: toProgress(raw.progress),
    history: toHistory(raw.statusHistory),
    buyer: toBuyer(raw.buyer),
    shipped: (raw.progress?.parcels?.shipped ?? 0) > 0,
    gstInvoice: raw.gstInvoice?.number ? { number: raw.gstInvoice.number, date: raw.gstInvoice.date ?? '' } : null,
    deliveredAt: raw.deliveredAt ?? raw.fulfillmentMetrics?.deliveredAt ?? null,
    shipments: (raw.shipments ?? []).map((sh) => ({
      status: sh.status ?? '',
      deliveredAt: sh.deliveredAt ?? null,
      lines: (sh.lines ?? []).map((l) => ({ itemId: String(l.itemId ?? ''), quantity: l.quantity ?? 0 })),
    })),
    fullRefundOnly: typeof raw.payment === 'object' && raw.payment?.fullRefundOnly === true,
    paidByLabel: (typeof raw.payment === 'object' && raw.payment?.emiPlanLabel) || null,
    tracking: {
      trackingNumber: raw.trackingNumber ?? '',
      courier: raw.carrier?.name ?? '',
      trackingUrl: raw.carrier?.trackingUrl ?? '',
      estimatedDelivery: raw.estimatedDelivery ?? '',
    },
    money: toOrderMoney(raw as unknown as Record<string, unknown>),
    shippingAddress: toShippingAddress(raw.shippingAddress),
    holdsReleasedAt: raw.holdsReleasedAt ?? null,
    payment: typeof raw.payment === 'object' && raw.payment
      ? { method: raw.payment.paymentMethod ?? '', status: raw.payment.status ?? '' }
      : null,
    cancellations: (raw.cancellations ?? []).map((c) => ({
      lines: (c.lines ?? []).map((l) => ({ itemId: String(l.itemId ?? ''), quantity: l.quantity ?? 0 })),
    })),
  };
}

/** The order's parcels: what is in each, the courier, its tracking number and steps. */
export async function fetchOrderParcels(orderId: string, signal?: AbortSignal): Promise<ParcelsView> {
  return toParcelsView(await api.get<Record<string, unknown>>(`/orders/${encodeURIComponent(orderId)}/shipments`, signal));
}

/**
 * A 5-minute private link to this customer's own GST invoice PDF. The server
 * checks the order is theirs; the system browser opens it (it has no app login).
 */
export async function fetchGstInvoiceLink(orderId: string): Promise<string> {
  const res = await api.get<{ url?: string }>(`/gst-invoices/mine/${encodeURIComponent(orderId)}/link`);
  if (!res.url) throw new Error('Could not prepare the download. Please try again.');
  return res.url;
}

/**
 * Cancel the customer's own order. The server decides whether it still can be
 * cancelled and records any refund; the app only passes the reason on.
 */
export async function cancelOrder(
  orderId: string,
  reason: string,
  notes: string,
): Promise<{ refundInitiated: boolean; refundAmount: number; refundTimeline: string | null; message: string; partial: boolean }> {
  const res = await api.put<{ refundInitiated?: boolean; refundAmount?: number; refundTimeline?: string | null; message?: string; partial?: boolean }>(
    `/orders/${encodeURIComponent(orderId)}/cancel`,
    { reason, ...(notes.trim() ? { notes: notes.trim() } : {}) },
  );
  return {
    refundInitiated: res.refundInitiated === true,
    refundAmount: res.refundAmount ?? 0,
    refundTimeline: res.refundTimeline ?? null,
    message: res.message ?? '',
    partial: res.partial === true,
  };
}

/**
 * Delete the customer's own cancelled order. The server re-checks (only a
 * cancelled or payment-failed order can go) and answers with its own message.
 */
export async function deleteOrder(orderId: string): Promise<void> {
  await api.del(`/orders/${encodeURIComponent(orderId)}`);
}

/** Can this order be rated, and the customer's rating so far. */
export async function fetchServiceRating(orderId: string, signal?: AbortSignal): Promise<ServiceRatingState> {
  return toRatingState(await api.get(`/order-ratings/mine/${encodeURIComponent(orderId)}`, signal));
}

export async function submitServiceRating(orderId: string, stars: number, comment: string): Promise<void> {
  const body = ratingBody(stars, comment);
  if (!body) throw new Error('Choose 1 to 5 stars.');
  await api.post(`/order-ratings/mine/${encodeURIComponent(orderId)}`, body);
}

/** The PDF receipt for one paid extra charge (the customer's own; the server checks). */
export async function fetchExtraChargeReceipt(orderId: string, extraId: string): Promise<Uint8Array> {
  return api.getBytes(`/orders/${encodeURIComponent(orderId)}/extra-charges/${encodeURIComponent(extraId)}/receipt`);
}
