'use client';

import type { StockStatus } from '@/lib/stock';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import apiClient from '@/lib/api';
import { emitCartAddIntent, emitCartAddSuccess } from '@/lib/festival/events';
import { AUTH_LOGIN_EVENT } from '@/lib/api-client';
import { API_ENDPOINTS } from '@/lib/constants';
import { useAuth } from './AuthContext';
import { ProductImage } from '@/lib/types';
import { trackAddToCart, trackRemoveFromCart } from '@/lib/analytics';
import { trackAddToCart as trackMetaAddToCart } from '@/lib/metaPixel';
import { trackGoogleAddToCart } from '@/lib/googleAdsEvents';

interface CartItem {
  product: {
    _id: string;
    name: string;
    /**
     * The product page's slug. The cart and checkout link each line to its page
     * with productUrl(); without it every line fell back to the /products list.
     */
    slug?: string | null;
    price: number;
    images: ProductImage[] | string;
    stock: StockStatus;
  };
  // For variable products: the chosen variant's id + label. A product+variant
  // pair is a distinct cart line, so both are needed to identify/mutate a line.
  variantId?: string | null;
  variantLabel?: string | null;
  // Authoritative per-unit line price (variant price for variable products).
  // Prefer this over product.price, which for variable products is only the range min.
  price?: number;
  quantity: number;
  /**
   * Catalogue id for this line, computed by the backend (utils/cartSerializer.js)
   * so it matches the Meta catalogue + Google Merchant Center feeds exactly.
   * Null when the product ref could not be populated (a stale line).
   *
   * This is the ONLY id the ad platforms can match an event to; our Mongo _id
   * matches no offer while looking like it should.
   */
  metaContentId?: string | null;
  /**
   * Set by the server (utils/cartSerializer.js) when this line's catalogue price has
   * changed since it was added: `from` the stored price, `to` the current one. The
   * cart and checkout print it as a notice; the browser never works it out itself.
   */
  priceChange?: { from: number; to: number } | null;
}

// Two cart lines are the same only when product AND variant match.
const isSameLine = (item: CartItem, productId: string, variantId?: string | null) =>
  item.product._id === productId && (item.variantId ?? null) === (variantId ?? null);

// Normalize a server cart payload into our client Cart shape (variant-aware).
const mapServerCart = (serverCart: any): Cart => ({
  _id: serverCart._id,
  items: (serverCart.items ?? []).map((item: any) => ({
    product: {
      _id: item.product._id,
      name: item.product.name,
      slug: item.product.slug ?? null,
      price: item.product.price,
      images: Array.isArray(item.product.images) ? item.product.images : [],
      stock: item.product.stock,
    },
    variantId: item.variantId ?? null,
    variantLabel: item.variantLabel ?? null,
    // The line price is authoritative (variant price for variable products);
    // the populated product.price is only the parent/range min.
    price: item.price,
    quantity: item.quantity,
    // Carried through deliberately: dropping it here silently disabled every
    // downstream ad event that needs a catalogue id (checkout's begin_checkout
    // reads cart.items[].metaContentId, and add_to_cart is fired below).
    metaContentId: item.metaContentId ?? null,
    priceChange: item.priceChange ?? null,
  })),
  total: serverCart.totalPrice || serverCart.total || 0,
  couponCode: serverCart.couponCode ?? null,
});

/**
 * Minimal product fields a caller can hand to `addToCart` so the optimistic
 * line for a *first* add renders with real name/price/image while the server
 * confirms. Optional — without it the item still counts instantly via a
 * lightweight placeholder line that the server response then replaces.
 */
export type OptimisticProduct = {
  name: string;
  price: number;
  images: ProductImage[] | string;
  stock: StockStatus;
  /** For variable products: the selected variant's label, shown on the optimistic line. */
  variantLabel?: string | null;
};

interface Cart {
  /**
   * null until the cart is actually persisted. GET /cart no longer creates a
   * document just because someone looked — it returns an empty cart shape and
   * the row is written on first add — so a shopper who has added nothing has no
   * cart id yet. Nothing reads this field; it is typed honestly rather than
   * asserting an id that may not exist.
   */
  _id: string | null;
  items: CartItem[];
  total: number;
  /** Coupon code the shopper applied. The discount itself is always priced server-side. */
  couponCode: string | null;
}

interface CartContextType {
  cart: Cart | null;
  itemCount: number;
  isLoading: boolean;
  error: string | null;
  addToCart: (productId: string, quantity?: number, snapshot?: OptimisticProduct, variantId?: string | null) => Promise<void>;
  removeFromCart: (productId: string, variantId?: string | null) => Promise<void>;
  updateQuantity: (productId: string, quantity: number, variantId?: string | null) => Promise<void>;
  clearCart: () => Promise<void>;
  refreshCart: () => Promise<void>;
  /**
   * Applies a coupon and reports what the SERVER decided.
   *
   * `discountApplied: false` is a real 200: the buyer typed a valid affiliate code but
   * had already spent their one discount from it. The code is remembered, the order will
   * go through at full price, and the affiliate is still credited — so callers must not
   * assume a resolved promise means money came off. Returning the outcome rather than
   * `void` is what lets the cart say so instead of flashing a green "applied".
   */
  applyCoupon: (code: string) => Promise<{ discountApplied: boolean; message?: string }>;
  removeCoupon: () => Promise<void>;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [isMounted, setIsMounted] = useState(false);

  // Tracks the AbortController for the current in-flight cart fetch so that a
  // new fetch triggered by an auth state change cancels the previous one before
  // it can resolve out of order and overwrite fresher cart state.
  const cartAbortRef = useRef<AbortController | null>(null);

  const refreshCart = useCallback(async () => {
    // Cancel any previous in-flight fetch before starting a new one so that
    // rapid auth state changes (login, session revalidation, logout) never
    // leave two concurrent requests that could resolve out of order.
    cartAbortRef.current?.abort();
    const controller = new AbortController();
    cartAbortRef.current = controller;
    const { signal } = controller;

    try {
      setIsLoading(true);
      setError(null);

      const response: any = await apiClient.get(API_ENDPOINTS.CART, { signal });

      if (response.success && response.cart) {
        setCart(mapServerCart(response.cart));
      } else {
        setCart(null);
      }
    } catch (err: any) {
      // Request was superseded by a newer fetch — discard silently.
      if (err.name === 'AbortError') return;

      console.error('Failed to load cart:', err);
      if (err.status === 429) {
        setError('Too many requests. Please wait a moment before trying again.');
        return;
      }
      setError(err.message);
      setCart(null);
    } finally {
      // Only clear the loading flag if this request was not superseded.
      // If it was aborted, a newer fetch is already running and will clear
      // it when it finishes.
      if (!signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  // After a failed cart write, re-read the server's cart instead of trusting the
  // local rollback. A request that timed out in transit (seen live: the backend
  // answered in 60 ms, the browser gave up at 30 s) may already have been applied,
  // so the rollback can show a quantity the server no longer holds, and checkout
  // then prices the server's number. Best effort: on failure keep the rollback and
  // leave the caller's error message alone.
  const reconcileWithServer = useCallback(async () => {
    try {
      const response: any = await apiClient.get(API_ENDPOINTS.CART);
      if (response?.success && response.cart) {
        setCart(mapServerCart(response.cart));
      }
    } catch {
      // Keep the rolled-back cart; the next refresh will correct it.
    }
  }, []);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Cancel any in-flight cart fetch on unmount.
  useEffect(() => {
    return () => { cartAbortRef.current?.abort(); };
  }, []);

  // Load cart once mounted and auth has settled.
  // Always fetch — backend resolves auth vs guest via cookie/x-session-id header.
  useEffect(() => {
    if (!isMounted || authLoading) return;
    refreshCart();
  }, [isAuthenticated, isMounted, authLoading, refreshCart]);

  // On a fresh login/register/social auth, merge the guest (session) cart into
  // the now-authenticated user's cart, then refresh so the badge reflects the
  // merged items. The merge endpoint claims the guest cart atomically, so this
  // is safe to fire even if the event lands more than once.
  useEffect(() => {
    const onLogin = async () => {
      try {
        await apiClient.post(API_ENDPOINTS.CART_MERGE, {});
      } catch (err) {
        // Non-fatal: even if the merge fails, still refresh to show the user's
        // server cart. The guest items remain claimable until a merge succeeds.
        console.error('Cart merge after login failed:', err);
      } finally {
        refreshCart();
      }
    };
    window.addEventListener(AUTH_LOGIN_EVENT, onLogin);
    return () => window.removeEventListener(AUTH_LOGIN_EVENT, onLogin);
  }, [refreshCart]);

  const addToCart = async (productId: string, quantity: number = 1, snapshot?: OptimisticProduct, variantId?: string | null) => {
    const previousCart = cart;
    const vId = variantId ?? null;

    // Festival effect hook (sparks + lamp to the cart). A synchronous, fire-and-
    // forget DOM event: nothing here awaits it, and the cart number below still
    // comes from the optimistic line and then the server response.
    emitCartAddIntent();

    // Optimistic update: reflect the add immediately so the cart badge responds on
    // tap instead of after the ~1s server round-trip. Lines are keyed by product +
    // variant, so adding a second model of the same product appends a new line.
    setCart(prev => {
      const base: Cart = prev ?? { _id: 'optimistic', items: [], total: 0, couponCode: null };
      const existingItem = base.items.find(item => isSameLine(item, productId, vId));
      if (existingItem) {
        return {
          ...base,
          items: base.items.map(item =>
            isSameLine(item, productId, vId)
              ? { ...item, quantity: item.quantity + quantity }
              : item
          ),
        };
      }
      return {
        ...base,
        items: [
          ...base.items,
          {
            product: {
              _id: productId,
              name: snapshot?.name ?? '',
              price: snapshot?.price ?? 0,
              images: snapshot?.images ?? [],
              stock: snapshot?.stock ?? 'in',
            },
            variantId: vId,
            variantLabel: snapshot?.variantLabel ?? null,
            price: snapshot?.price ?? 0,
            quantity,
          },
        ],
      };
    });

    try {
      setIsLoading(true);
      setError(null);

      const response: any = await apiClient.post(API_ENDPOINTS.CART_ADD, {
        productId,
        quantity,
        ...(vId && { variantId: vId }),
      });

      if (response.success && response.cart) {
        const cartData = mapServerCart(response.cart);
        setCart(cartData);
        // Christmas: the gift flies to the cart only once the server has the line.
        emitCartAddSuccess();

        // Analytics: add_to_cart (ADR-005)
        const added = cartData.items.find(i => isSameLine(i, productId, vId));
        if (added) {
          trackAddToCart({ id: productId, name: added.product.name, price: added.price ?? added.product.price, quantity });

          // Ad-platform AddToCart fires HERE, for every add path in the app —
          // PDP buy box, mobile sticky bar, every product card and carousel,
          // wishlist, "buy it again". Instrumenting call sites individually is
          // how the grids and the mobile bar ended up silently untracked; there
          // is exactly one way into the cart, so there is exactly one place to
          // report it.
          //
          // The id comes from the SERVER response (cartSerializer), not from
          // whatever list payload the caller happened to render with, so it is
          // always the real catalogue id. A line with no id (unpopulated/stale
          // product) is skipped rather than sent with an internal Mongo id that
          // matches no offer.
          const unitPrice = added.price ?? added.product.price ?? 0;
          if (added.metaContentId) {
            trackMetaAddToCart(added.metaContentId, unitPrice * quantity, quantity);
            trackGoogleAddToCart(added.metaContentId, unitPrice * quantity, quantity);
          }
        }
      } else {
        setCart(previousCart);
        throw new Error(response.message || 'Failed to add to cart');
      }
    } catch (err: any) {
      // Roll the optimistic update back to the last known-good cart. The cart
      // API supports guests via the x-session-id header (optionalAuth), so a
      // failure here is a real error — surface it rather than swallowing it,
      // otherwise callers show a false "Added to cart" toast while the badge
      // never updates.
      setCart(previousCart);
      void reconcileWithServer();

      const errorMessage = err.message || 'Failed to add item to cart';
      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };
  
  const removeFromCart = async (productId: string, variantId?: string | null) => {
    const vId = variantId ?? null;
    // Capture item details before removal for analytics.
    const removed = cart?.items.find(i => isSameLine(i, productId, vId));
    const previousCart = cart;

    // Optimistic update: drop the exact line (product + variant) immediately.
    if (cart) {
      setCart({
        ...cart,
        items: cart.items.filter(item => !isSameLine(item, productId, vId)),
      });
    }

    try {
      setIsLoading(true);
      setError(null);

      const url = API_ENDPOINTS.CART_REMOVE(productId) + (vId ? `?variantId=${encodeURIComponent(vId)}` : '');
      const response: any = await apiClient.delete(url);

      if (response.success && response.cart) {
        // Analytics: remove_from_cart (ADR-005)
        if (removed) {
          trackRemoveFromCart({ id: productId, name: removed.product.name, price: removed.price ?? removed.product.price, quantity: removed.quantity });
        }

        setCart(mapServerCart(response.cart));
      }
    } catch (err: any) {
      // Roll the optimistic removal back to the last known-good cart.
      setCart(previousCart);
      void reconcileWithServer();

      const errorMessage = err.message || 'Failed to remove item from cart';
      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const updateQuantity = async (productId: string, quantity: number, variantId?: string | null) => {
    const previousCart = cart;
    const vId = variantId ?? null;

    // Optimistic update: reflect the new quantity on the exact line (product +
    // variant). Guard against non-positive values (the cart UI uses removeFromCart
    // for zero) so the badge count never goes negative.
    if (cart && quantity > 0) {
      setCart({
        ...cart,
        items: cart.items.map(item =>
          isSameLine(item, productId, vId) ? { ...item, quantity } : item
        ),
      });
    }

    try {
      setIsLoading(true);
      setError(null);

      const response: any = await apiClient.put(API_ENDPOINTS.CART_UPDATE(productId), {
        quantity,
        ...(vId && { variantId: vId }),
      });

      if (response.success && response.cart) {
        setCart(mapServerCart(response.cart));
      }
    } catch (err: any) {
      // Roll the optimistic quantity change back to the last known-good cart.
      setCart(previousCart);
      void reconcileWithServer();

      const errorMessage = err.message || 'Failed to update cart';
      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const clearCart = async () => {
    try {
      setIsLoading(true);
      setError(null);
      
      const response: any = await apiClient.delete(API_ENDPOINTS.CART_CLEAR);
      
      if (response.success) {
        setCart(null);
      }
    } catch (err: any) {
      const errorMessage = err.message || 'Failed to clear cart';
      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };
  
  // Coupon lives on the cart so it survives the trip to checkout. The server validates
  // the code against the cart before storing it, and rejects with a buyer-facing reason
  // (expired, min cart value, login required, …) which we surface to the caller.
  const applyCoupon = async (code: string) => {
    setError(null);
    const response: any = await apiClient.put(API_ENDPOINTS.CART_COUPON, { code });
    if (response.success) await refreshCart();
    // Default TRUE: an older server that does not send the flag only ever returned 200
    // when a discount really did apply, so absence means "applied" for it.
    return {
      discountApplied: response?.discountApplied !== false,
      message: response?.message,
    };
  };

  const removeCoupon = async () => {
    setError(null);
    const response: any = await apiClient.delete(API_ENDPOINTS.CART_COUPON);
    if (response.success) await refreshCart();
  };

  // Calculate item count consistently
  const itemCount = cart?.items?.reduce((count, item) => count + item.quantity, 0) || 0;
  
  // Ensure consistent value object structure
  const value: CartContextType = {
    cart,
    itemCount,
    isLoading,
    error,
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    refreshCart,
    applyCoupon,
    removeCoupon,
  };
  
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}

export default CartContext;