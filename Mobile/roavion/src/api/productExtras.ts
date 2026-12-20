/**
 * Product-page extras the website shows around the buy box: related products,
 * delivery estimate and fee mode, the festival offer ladder, the backorder waiting
 * list and the brand header. Reads only, except the waiting list.
 *
 * Nothing here is a charge. Prices shown with these are the catalogue's; what a
 * customer pays always comes from the checkout quote.
 */
import { api } from './client';
import { toProduct, type Product, type RawProduct } from './catalogue';
import { idsForRequest, toPublicDeliveryFees, toWindow, zeroDeliveryIds, type DeliveryWindow, type PublicDeliveryFees } from '../product/delivery';
import type { PublicFestivalOffer } from '../product/festivalOffer';
import { toBrandDetails, waitlistPhone, type BrandDetails } from '../product/productRules';

/** Same cap as the website's rails (components/products/ProductRail.tsx RAIL_LIMIT). */
export const RAIL_LIMIT = 9;

const listable = (p: Product) => !!p.name && p.price > 0 && !!p.image;

/** "Similar products" — the server picks them (same category / brand / vehicle). */
export async function fetchSimilar(productId: string, signal?: AbortSignal): Promise<Product[]> {
  const res = await api.get<{ products?: RawProduct[] }>(`/products/${encodeURIComponent(productId)}/similar?limit=${RAIL_LIMIT}`, signal);
  return (res.products ?? []).map(toProduct).filter(listable).filter((p) => p.id !== productId);
}

/** "Frequently bought together" — the admin-curated complementary products. */
export async function fetchComplementary(productId: string, signal?: AbortSignal): Promise<Product[]> {
  const res = await api.get<{ products?: RawProduct[] }>(`/products/${encodeURIComponent(productId)}/complementary?limit=${RAIL_LIMIT}`, signal);
  return (res.products ?? []).map(toProduct).filter(listable).filter((p) => p.id !== productId);
}

/** Delivery window per product id; a product the server has no window for is absent. */
export async function fetchDeliveryEstimates(ids: string[], signal?: AbortSignal): Promise<Record<string, DeliveryWindow>> {
  const list = idsForRequest(ids);
  if (!list.length) return {};
  const res = await api.get<{ estimates?: { products?: Record<string, unknown> } }>(
    `/delivery-fees/estimates?ids=${encodeURIComponent(list.join(','))}`,
    signal,
  );
  const out: Record<string, DeliveryWindow> = {};
  for (const [id, raw] of Object.entries(res.estimates?.products ?? {})) {
    const w = toWindow(raw);
    if (w) out[id] = w;
  }
  return out;
}

/** Whether delivery fees are charged and whether the ₹0-delivery offer is on. */
export async function fetchPublicDeliveryFees(signal?: AbortSignal): Promise<PublicDeliveryFees | null> {
  const res = await api.get<{ deliveryFees?: unknown }>('/delivery-fees/public', signal);
  return toPublicDeliveryFees(res.deliveryFees);
}

/** Ids of products with ₹0 delivery right now (one request per list). */
export async function fetchZeroDeliveryIds(ids: string[], signal?: AbortSignal): Promise<string[]> {
  const list = idsForRequest(ids);
  if (!list.length) return [];
  const res = await api.get<{ waivers?: unknown }>(`/delivery-fees/card-waivers?ids=${encodeURIComponent(list.join(','))}`, signal);
  return [...zeroDeliveryIds(res.waivers)];
}

/** The festival price ladder while an offer is switched on, else null. */
export async function fetchFestivalOffer(signal?: AbortSignal): Promise<PublicFestivalOffer | null> {
  const res = await api.get<{ offer?: PublicFestivalOffer | null }>('/festival-offer/active', signal);
  const o = res.offer;
  return o && typeof o.code === 'string' && Array.isArray(o.tiers) ? o : null;
}

// ── Waiting list (backorder items) ───────────────────────────────────────────

/** The caller's own waiting-list request for this product / model, or null. */
export async function findMyWaitlist(productId: string, variantId: string | null, signal?: AbortSignal): Promise<string | null> {
  const res = await api.get<{ requests?: { _id?: string; variantId?: string | null }[] }>(
    `/stock-notifications/mine?productId=${encodeURIComponent(productId)}&kind=backorder`,
    signal,
  );
  const match = (res.requests ?? []).find((r) => (r.variantId ?? null) === (variantId ?? null));
  return match?._id ? String(match._id) : null;
}

/** Join. The phone goes in the body only (never a URL); the server checks it again. */
export async function joinWaitlist(productId: string, variantId: string | null, phone: string): Promise<string | null> {
  const res = await api.post<{ request?: { _id?: string } }>(`/products/${encodeURIComponent(productId)}/join-waitlist`, {
    ...(variantId ? { variantId } : {}),
    phone: waitlistPhone(phone),
  });
  return res.request?._id ? String(res.request._id) : findMyWaitlist(productId, variantId);
}

export async function leaveWaitlist(requestId: string): Promise<void> {
  await api.del(`/stock-notifications/${encodeURIComponent(requestId)}`);
}

// ── Brand ────────────────────────────────────────────────────────────────────

export async function fetchBrandDetails(name: string, signal?: AbortSignal): Promise<BrandDetails> {
  const res = await api.get<{ brand?: unknown }>(`/products/brands/${encodeURIComponent(name)}/details`, signal);
  return toBrandDetails(res.brand, name);
}
