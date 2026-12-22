/** React side of the Carkart shop: cache keys, the cart, the saved send key. */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useInfiniteQuery, useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/session';
import { rolesOf } from '../features/roles';
import { newKey } from '../lib/moveKey';
import { useSettings } from '../settings/SettingsProvider';
import { shop, type Cart, type ShopFilters } from './index';
import { newerCart, sideOf } from './rules';
import { sendKeys } from './sendKey';

export const shopKeys = {
  products: (f: ShopFilters) => ['shop', 'products', f] as const,
  product: (id: string) => ['shop', 'product', id] as const,
  options: (kind: string) => ['shop', 'options', kind] as const,
  cart: ['shop', 'cart'] as const,
  sendDetails: ['shop', 'send-details'] as const,
  quotes: ['shop', 'quotes'] as const,
  quote: (id: string) => ['shop', 'quote', id] as const,
  orders: ['shop', 'orders'] as const,
  order: (id: string) => ['shop', 'order', id] as const,
};
const CART_WRITE = ['shop', 'cart-write'];

/** A clear "no" (404, 403…) is not asked again; a lost connection is, once. */
export const retryShop = (n: number, e: Error) => n < 1 && !((e as { status?: number }).status ?? 0);

/** 'buy' = the Carkart half. Accounts with both roles switch on Home. */
export function useSide() {
  const { account } = useSession();
  const { settings } = useSettings();
  return sideOf(rolesOf(account), settings.side);
}

export const useCart = (enabled = true) => useQuery({ queryKey: shopKeys.cart, queryFn: () => shop.cart(), retry: retryShop, enabled });
export const putCart = (qc: QueryClient, cart: Cart) => qc.setQueryData<Cart>(shopKeys.cart, (now) => newerCart(now, cart));

/** Set one line. One request at a time, in the order they were asked for; the cart shown is always the server's. */
export function useSetLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: CART_WRITE,
    scope: { id: 'carkart-cart' },
    mutationFn: (v: { productId: string; variantId: string | null; quantity: number }) => shop.setItem(v.productId, v.variantId, v.quantity),
    onMutate: () => qc.cancelQueries({ queryKey: shopKeys.cart }),
    onSuccess: (cart) => putCart(qc, cart),
    onError: () => qc.invalidateQueries({ queryKey: shopKeys.cart }),
  });
}
export const useCartBusy = () => useIsMutating({ mutationKey: CART_WRITE }) > 0;

const KEY = 'partner.carkart.send.v1';
export const orderKeys = sendKeys(
  Platform.OS === 'web'
    ? { get: () => globalThis.localStorage?.getItem(KEY) ?? null, set: (v) => globalThis.localStorage?.setItem(KEY, v) }
    : { get: () => SecureStore.getItem(KEY), set: (v) => SecureStore.setItem(KEY, v) },
  newKey,
);

// ── what the shop list is filtered by (kept while the app is open) ──
export const NO_FILTERS: ShopFilters = { q: '', category: null, brand: null, vehicle: null, inStock: false, sort: 'relevance' };
let filters = NO_FILTERS;
const listeners = new Set<() => void>();
export function setFilters(patch: Partial<ShopFilters>) {
  filters = { ...filters, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useFilters = () => useSyncExternalStore(subscribe, () => filters, () => filters);

// ── quotes and orders (Home and the Orders tab share these) ──
export const useQuotes = (enabled = true) => useInfiniteQuery({
  queryKey: shopKeys.quotes, queryFn: ({ pageParam }) => shop.quotes(pageParam),
  initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor, retry: retryShop, enabled,
});
export const useOrders = (enabled = true) => useInfiniteQuery({
  queryKey: shopKeys.orders, queryFn: ({ pageParam }) => shop.orders(pageParam),
  initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor, retry: retryShop, enabled,
});
