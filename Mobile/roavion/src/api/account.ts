/**
 * Sign-in, the signed-in customer, and their orders.
 *
 * The API sets httpOnly cookies on login, which React Native's networking layer
 * stores per app install — so after logging in, later calls are authenticated
 * without the app ever handling a token. If the backend also returns a token in
 * the body (its documented mobile path), we keep it as a belt-and-braces header.
 */
import { api, resetGuestSession, setAccessToken } from './client';
import type { OrderMomentData } from '../orders/momentCopy';
import { parseMoment } from '../orders/momentParse';
import { customerOrderRef } from '../orders/orderRef';

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: 'customer' | 'staff' | 'admin';
  isVerified?: boolean;
}

interface AuthResponse {
  user?: { _id?: string; id?: string; name?: string; email?: string; phone?: string; role?: string; isVerified?: boolean };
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
});

async function keepToken(res: AuthResponse) {
  const token = res.accessToken ?? res.token;
  if (token) await setAccessToken(token);
}

export async function login(email: string, password: string): Promise<Customer> {
  const res = await api.post<AuthResponse>('/auth/login', { email: email.trim().toLowerCase(), password });
  await keepToken(res);
  return toCustomer(res.user);
}

export async function register(name: string, email: string, password: string, phone?: string): Promise<Customer> {
  const res = await api.post<AuthResponse>('/auth/register', {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
    ...(phone ? { phone: phone.trim() } : {}),
  });
  await keepToken(res);
  return toCustomer(res.user);
}

/** Who am I? Resolves to null when nobody is signed in — never throws for 401. */
export async function fetchMe(signal?: AbortSignal): Promise<Customer | null> {
  try {
    const res = await api.get<AuthResponse>('/auth/me', signal);
    const customer = toCustomer(res.user);
    return customer.id ? customer : null;
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  try {
    await api.post('/auth/logout', {});
  } catch {
    // Signing out locally must succeed even if the call fails.
  }
  await setAccessToken(null);
  // A fresh guest id, so the next person on this phone starts with an empty cart.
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
}

export interface Order {
  id: string;
  code: string;
  status: string;
  paymentStatus: string;
  total: number;
  placedAt: string;
  items: OrderLine[];
}

interface RawOrder {
  _id: string;
  wpId?: number;
  status?: string;
  paymentStatus?: string;
  totalAmount?: number;
  createdAt?: string;
  items?: { name?: string; quantity?: number; price?: number; image?: string;
    product?: { images?: { url?: string; isPrimary?: boolean }[] } }[];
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
  total: o.totalAmount ?? 0,
  placedAt: o.createdAt ?? '',
  items: (o.items ?? []).map((i) => ({
    name: i.name ?? 'Item',
    quantity: i.quantity ?? 1,
    price: i.price ?? 0,
    image: i.image || (i.product?.images?.find((x) => x.isPrimary) ?? i.product?.images?.[0])?.url || '',
  })),
});

export async function fetchOrders(signal?: AbortSignal): Promise<Order[]> {
  const res = await api.get<{ orders?: RawOrder[] }>('/orders?limit=30', signal);
  return (res.orders ?? []).map(toOrder);
}

/** One order, plus the server-chosen picture for its latest update. */
export interface OrderDetail extends Order {
  /** null when the server sent none (or one this app version doesn't know). */
  moment: OrderMomentData | null;
  /** At least one parcel is with the courier (server `progress.parcels.shipped`). */
  shipped: boolean;
  /** The GST invoice Accounts uploaded after dispatch (number + YYYY-MM-DD), else null. */
  gstInvoice: { number: string; date: string } | null;
}

type RawOrderDetail = RawOrder & {
  moment?: unknown;
  progress?: { parcels?: { shipped?: number } };
  gstInvoice?: { number?: string; date?: string } | null;
};

export async function fetchOrder(id: string, signal?: AbortSignal): Promise<OrderDetail> {
  const res = await api.get<{ order?: RawOrderDetail } & RawOrderDetail>(`/orders/${encodeURIComponent(id)}`, signal);
  const raw = (res.order ?? res) as RawOrderDetail;
  return {
    ...toOrder(raw),
    moment: parseMoment(raw.moment),
    shipped: (raw.progress?.parcels?.shipped ?? 0) > 0,
    gstInvoice: raw.gstInvoice?.number ? { number: raw.gstInvoice.number, date: raw.gstInvoice.date ?? '' } : null,
  };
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
