/**
 * Cart and checkout.
 *
 * MONEY RULE, same as the website: the app never calculates or sends a price.
 * It sends product ids and quantities; the server returns every amount. A
 * tampered app can therefore change what it asks for, never what it pays.
 */
import { api } from './client';
import type { ApiImage } from './catalogue';
import { cartNotes, priceNow, type CartNote } from '../cart/cartRules';
import { toCheckoutQuote, type CheckoutQuote } from '../checkout/summary';

export interface CartLine {
  productId: string;
  variantId: string | null;
  name: string;
  slug: string;
  image: string;
  /** Unit price, as returned by the server. */
  price: number;
  /** Today's price, when it moved since the item was added: what checkout will charge. */
  priceNow: number | null;
  /** Price × quantity worked out by the server; null from a server that does not send it yet. */
  lineTotal: number | null;
  quantity: number;
  stock: 'in' | 'low' | 'out';
  variantLabel?: string | null;
}

export interface Cart {
  items: CartLine[];
  totalItems: number;
  /** Server-computed subtotal. The real total comes from the checkout quote. */
  totalPrice: number;
  couponCode: string | null;
  /** Items the server took out because they are no longer sold. */
  notes: CartNote[];
}

interface RawCartItem {
  product?: { _id?: string; name?: string; slug?: string; images?: ApiImage[]; stock?: string; price?: number } | string;
  productId?: string;
  variantId?: string | null;
  variantLabel?: string | null;
  name?: string;
  price?: number;
  priceChange?: { from: number; to: number } | null;
  lineTotal?: number;
  quantity?: number;
  image?: string;
}

const firstImage = (images?: ApiImage[]) => (images?.find((i) => i.isPrimary) ?? images?.[0])?.url ?? '';

function toLine(raw: RawCartItem): CartLine {
  const product = typeof raw.product === 'object' && raw.product ? raw.product : undefined;
  return {
    productId: product?._id ?? raw.productId ?? (typeof raw.product === 'string' ? raw.product : ''),
    variantId: raw.variantId ?? null,
    name: raw.name ?? product?.name ?? 'Item',
    slug: product?.slug ?? '',
    image: raw.image || firstImage(product?.images),
    price: raw.price ?? product?.price ?? 0,
    priceNow: priceNow(raw.priceChange),
    lineTotal: typeof raw.lineTotal === 'number' ? raw.lineTotal : null,
    quantity: raw.quantity ?? 1,
    stock: (product?.stock as CartLine['stock']) ?? 'in',
    variantLabel: raw.variantLabel ?? null,
  };
}

const toCart = (raw: {
  items?: RawCartItem[];
  totalItems?: number;
  totalPrice?: number;
  couponCode?: string | null;
}): Cart => ({
  items: (raw.items ?? []).map(toLine),
  totalItems: raw.totalItems ?? 0,
  totalPrice: raw.totalPrice ?? 0,
  couponCode: raw.couponCode ?? null,
  notes: [],
});

export async function fetchCart(signal?: AbortSignal): Promise<Cart> {
  const res = await api.get<{ cart?: Parameters<typeof toCart>[0]; recentChanges?: unknown }>('/cart', signal);
  return { ...toCart(res.cart ?? {}), notes: cartNotes(res.recentChanges) };
}

export async function addToCart(productId: string, quantity = 1, variantId?: string | null): Promise<Cart> {
  const res = await api.post<{ cart?: Parameters<typeof toCart>[0] }>('/cart/add', {
    productId,
    quantity,
    ...(variantId ? { variantId } : {}),
  });
  return toCart(res.cart ?? {});
}

export async function updateQuantity(productId: string, quantity: number, variantId?: string | null): Promise<Cart> {
  const res = await api.put<{ cart?: Parameters<typeof toCart>[0] }>(`/cart/update/${productId}`, {
    quantity,
    ...(variantId ? { variantId } : {}),
  });
  return toCart(res.cart ?? {});
}

export async function removeFromCart(productId: string, variantId?: string | null): Promise<Cart> {
  const query = variantId ? `?variantId=${encodeURIComponent(variantId)}` : '';
  const res = await api.del<{ cart?: Parameters<typeof toCart>[0] }>(`/cart/remove/${productId}${query}`);
  return toCart(res.cart ?? {});
}

/** Take everything out. The server empties the cart and answers with it. */
export async function clearCart(): Promise<Cart> {
  const res = await api.del<{ cart?: Parameters<typeof toCart>[0] }>('/cart/clear');
  return toCart(res.cart ?? {});
}

/** Hand a guest cart to the account that just signed in. */
export async function mergeGuestCart(): Promise<void> {
  await api.post('/cart/merge', {});
}

/**
 * The server's price for this cart: items, coupon, Karma Points and delivery.
 * The app shows it and never works one out itself (src/checkout/summary.ts).
 */
export async function fetchQuote(body: Record<string, unknown>, signal?: AbortSignal): Promise<CheckoutQuote> {
  const res = await api.post<{ quote?: Record<string, unknown> }>('/checkout/quote', body, signal);
  return toCheckoutQuote(res.quote);
}

/**
 * Put a coupon on the cart. The SERVER decides whether it applies; a code it
 * refuses comes back as an error with the reason. `discountApplied: false` means
 * the code was saved but takes no money off this cart (the server says why).
 */
export async function applyCoupon(code: string): Promise<{ cart: Cart; discountApplied: boolean; message: string }> {
  const res = await api.put<{ cart?: Parameters<typeof toCart>[0]; discountApplied?: boolean; message?: string }>(
    '/cart/coupon',
    { code },
  );
  return { cart: toCart(res.cart ?? {}), discountApplied: res.discountApplied !== false, message: res.message ?? '' };
}

export async function removeCoupon(): Promise<Cart> {
  const res = await api.del<{ cart?: Parameters<typeof toCart>[0] }>('/cart/coupon');
  return toCart(res.cart ?? {});
}

/** Public promo codes the shop advertises (same list as the website cart). Hidden codes still work when typed. */
export async function fetchAvailableCoupons(signal?: AbortSignal): Promise<{ code: string; description: string }[]> {
  const res = await api.get<{ coupons?: { code?: string; description?: string }[] }>('/coupons/available', signal);
  return (res.coupons ?? [])
    .filter((c): c is { code: string; description?: string } => typeof c.code === 'string' && !!c.code)
    .map((c) => ({ code: c.code, description: c.description ?? '' }));
}
