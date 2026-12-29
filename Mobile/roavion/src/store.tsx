/**
 * App-wide state: who is signed in, what is in the cart, and the saved vehicle.
 *
 * The cart lives on the SERVER (same cart the website uses), so this holds only
 * the latest server response plus the in-flight flag the UI needs. Nothing here
 * decides a price.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState as RNAppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { parseCachedCustomer, shouldClearCustomerCache } from './account/sessionCache';
import * as SecureStore from 'expo-secure-store';
import {
  addToCart as apiAdd,
  applyCoupon as apiApplyCoupon,
  clearCart as apiClear,
  removeCoupon as apiRemoveCoupon,
  fetchCart,
  mergeGuestCart,
  removeFromCart as apiRemove,
  updateQuantity as apiUpdate,
  type Cart,
} from './api/cart';
import {
  deleteMyAccount, fetchMe, login as apiLogin, loginWithApple as apiLoginWithApple, loginWithGoogle as apiLoginWithGoogle,
  logout as apiLogout, register as apiRegister, type Customer,
} from './api/account';
import { getRefreshToken, setSessionEndedListener } from './api/client';
import { createCartGuard } from './cart/cartGuard';
import { askGoogle } from './auth/googleSignIn';
import { askApple } from './auth/appleSignIn';
import { disablePushForThisPhone, ensurePushRegistered } from './notifications/push';
import { mergeNotes, type CartNote } from './cart/cartRules';
import { setSavedAccount } from './product/useSaved';

import {
  activeVehicle, addVehicle, NO_VEHICLES, parseVehicles, removeVehicle, selectVehicle, serializeVehicles, vehicleKey,
  type MyVehicles, type Vehicle,
} from './garage/vehicles';

/** The one vehicle older app versions saved; read once to carry it into the list. */
const LEGACY_GARAGE_KEY = 'roavion.garage';
const VEHICLES_KEY = 'roavion.vehicles';
/** Last-known profile, so an offline launch does not look signed out. */
const ME_KEY = 'roavion.me';
/** How often to re-ask "who am I?" while the answer is unknown (offline launch). */
const ME_RETRY_MS = 20_000;

export type Garage = Vehicle;

interface AppState {
  /** null = signed out, undefined = still checking on launch. */
  customer: Customer | null | undefined;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (name: string, email: string, password: string, phone?: string, accountType?: Record<string, unknown>) => Promise<void>;
  /** Opens Google in the phone's browser. Rejects with GoogleSignInCancelled when the customer backs out. */
  signInWithGoogle: () => Promise<void>;
  /** iOS only. Rejects with the native error when the customer closes Apple's sheet (see isAppleCancel). */
  signInWithApple: () => Promise<void>;
  signOut: () => Promise<void>;
  /**
   * Delete the account on the server, then forget it on this phone. Pass the
   * one-time Apple code when the account uses Sign in with Apple.
   */
  deleteAccount: (appleAuthorizationCode?: string | null) => Promise<void>;
  /** After the server saved a profile edit: show the new details everywhere. */
  patchCustomer: (patch: Partial<Omit<Customer, 'id' | 'email' | 'role'>>) => void;
  /** Re-read "who am I?" quietly (photo, account type, verified email). Keeps what it knew when offline. */
  refreshCustomer: () => Promise<void>;

  cart: Cart;
  cartBusy: boolean;
  /** The last cart load failed (offline / server error). Display only — the cart itself is unchanged. */
  cartError: boolean;
  /** Items the server took out because they are no longer sold, until the customer has seen them. */
  cartNotes: CartNote[];
  dismissCartNotes: () => void;
  refreshCart: () => Promise<void>;
  addItem: (productId: string, quantity?: number, variantId?: string | null) => Promise<void>;
  setQuantity: (productId: string, quantity: number, variantId?: string | null) => Promise<void>;
  removeItem: (productId: string, variantId?: string | null) => Promise<void>;
  /** Take every item out of the cart. */
  clearCart: () => Promise<void>;
  /**
   * Coupon on the cart. The server decides; a refused code rejects with its reason.
   * `discountApplied: false` = saved, but no money off this cart (see `message`).
   */
  applyCoupon: (code: string) => Promise<{ discountApplied: boolean; message: string }>;
  removeCoupon: () => Promise<void>;

  /** The current vehicle: "fits my car" everywhere, and the one the 3D garage opens. */
  garage: Garage | null;
  /** Every saved vehicle, newest first (the current one included). */
  garages: Garage[];
  /** Save a vehicle and make it the current one; null forgets the current one. */
  saveGarage: (garage: Garage | null) => void;
  /** Switch to another saved vehicle. */
  selectGarage: (garage: Garage) => void;
  /** Forget a saved vehicle. */
  removeGarage: (garage: Garage) => void;
}

const EMPTY_CART: Cart = { items: [], totalItems: 0, totalPrice: 0, couponCode: null, notes: [] };

/** Away longer than this: the cart is read again on return. */
const CART_STALE_MS = 60_000;

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [customer, setCustomer] = useState<Customer | null | undefined>(undefined);
  // True while a session exists but the server could not yet confirm who it is.
  const [meUnknown, setMeUnknown] = useState(false);

  // Remember the signed-in profile for the next offline launch; forget it on sign-out.
  useEffect(() => {
    if (customer === undefined) return;
    if (customer) void SecureStore.setItemAsync(ME_KEY, JSON.stringify(customer)).catch(() => {});
    else if (!meUnknown) void SecureStore.deleteItemAsync(ME_KEY).catch(() => {});
  }, [customer, meUnknown]);

  // Re-ask "who am I?" when signal may be back: on a timer and when the app returns to the front.
  useEffect(() => {
    if (!meUnknown) return;
    let alive = true;
    const recheck = async () => {
      const me = await fetchMe();
      if (!alive || me === 'unknown') return;
      setCustomer(me);
      setMeUnknown(false);
    };
    const timer = setInterval(recheck, ME_RETRY_MS);
    const sub = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') void recheck();
    });
    return () => {
      alive = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [meUnknown]);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState(false);
  const [cartNotes, setCartNotes] = useState<CartNote[]>([]);
  const dismissedNotes = useRef(new Set<string>()).current;
  const [vehicles, setVehicles] = useState<MyVehicles>(NO_VEHICLES);
  /** Nothing is written back before the saved list has been read (it would wipe it). */
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false);

  /** Answers can land out of order; the guard says which one may be shown. */
  const guard = useRef(createCartGuard()).current;

  const refreshCart = useCallback(async () => {
    const mayShow = guard.startRead();
    try {
      const next = await fetchCart();
      // Kept even when a newer answer wins below: only one read reports a removal first.
      setCartNotes((now) => mergeNotes(now, next.notes, dismissedNotes));
      if (!mayShow()) return;
      setCart(next);
      setCartError(false);
    } catch {
      if (!mayShow()) return;
      // Offline or a blip: keep showing the last known cart rather than emptying it,
      // and let the cart screen say so (with a retry) instead of looking empty.
      setCartError(true);
    }
  }, [guard, dismissedNotes]);

  const dismissCartNotes = useCallback(() => {
    setCartNotes((now) => {
      now.forEach((n) => dismissedNotes.add(n.key));
      return now.length ? [] : now;
    });
  }, [dismissedNotes]);

  // Back in the app after a while: prices, stock or the website may have changed the cart.
  useEffect(() => {
    let leftAt = 0;
    const sub = RNAppState.addEventListener('change', (state) => {
      if (state === 'background') leftAt = Date.now();
      else if (state === 'active' && leftAt && Date.now() - leftAt > CART_STALE_MS) { leftAt = 0; void refreshCart(); }
    });
    return () => sub.remove();
  }, [refreshCart]);

  // On launch: restore the session, the cart and the saved vehicle together.
  useEffect(() => {
    (async () => {
      const [me, saved, legacy] = await Promise.all([
        fetchMe(),
        SecureStore.getItemAsync(VEHICLES_KEY).catch(() => null),
        SecureStore.getItemAsync(LEGACY_GARAGE_KEY).catch(() => null),
      ]);
      if (me === 'unknown') {
        // Could not ask the server (offline, timeout). Still holding a session?
        // Then show the last-known profile and re-ask later, instead of looking
        // signed out for the whole launch.
        const hasSession = !!(await getRefreshToken().catch(() => null));
        const cached = hasSession ? parseCachedCustomer(await SecureStore.getItemAsync(ME_KEY).catch(() => null)) : null;
        setCustomer(cached);
        setMeUnknown(hasSession);
      } else {
        setCustomer(me);
      }
      // A corrupt value reads as no vehicles; it never blocks the launch. A car
      // saved in the moment before this read finished is kept on top.
      setVehicles((now) => {
        let merged = parseVehicles(saved, legacy);
        for (const v of [...now.list].reverse()) merged = addVehicle(merged, v);
        return now.active ? selectVehicle(merged, now.active) : merged;
      });
      setVehiclesLoaded(true);
      await refreshCart();
    })();
  }, [refreshCart]);

  const signIn = useCallback(async (email: string, password: string) => {
    const me = await apiLogin(email, password);
    setCustomer(me);
    setMeUnknown(false);
    // Anything added before signing in should follow them into their account.
    await mergeGuestCart().catch(() => {});
    await refreshCart();
  }, [refreshCart]);

  const signUp = useCallback(async (name: string, email: string, password: string, phone?: string, accountType?: Record<string, unknown>) => {
    const me = await apiRegister(name, email, password, phone, accountType);
    setCustomer(me);
    setMeUnknown(false);
    await mergeGuestCart().catch(() => {});
    await refreshCart();
  }, [refreshCart]);

  const signInWithGoogle = useCallback(async () => {
    const { code, verifier } = await askGoogle();
    const me = await apiLoginWithGoogle(code, verifier);
    setCustomer(me);
    setMeUnknown(false);
    await mergeGuestCart().catch(() => {});
    await refreshCart();
  }, [refreshCart]);

  const signInWithApple = useCallback(async () => {
    const { identityToken, nonce, fullName } = await askApple();
    const me = await apiLoginWithApple({ identityToken, nonce, fullName });
    setCustomer(me);
    setMeUnknown(false);
    await mergeGuestCart().catch(() => {});
    await refreshCart();
  }, [refreshCart]);

  // The server ended the session (signed out everywhere, password changed…):
  // show the customer as signed out instead of a screen full of errors.
  useEffect(() => {
    setSessionEndedListener(() => {
      setMeUnknown(false);
      setCustomer(null);
      void refreshCart();
    });
    return () => setSessionEndedListener(null);
  }, [refreshCart]);

  const signOut = useCallback(async () => {
    // While still signed in: this phone stops getting this customer's updates.
    await disablePushForThisPhone();
    await apiLogout();
    setMeUnknown(false);
    setCustomer(null);
    guard.reset();
    setCart(EMPTY_CART);
    setCartNotes([]);
  }, [guard]);

  const deleteAccount = useCallback(async (appleAuthorizationCode?: string | null) => {
    // The server removes this customer's push devices itself; locally we only forget the session.
    await deleteMyAccount(appleAuthorizationCode);
    setMeUnknown(false);
    setCustomer(null);
    guard.reset();
    setCart(EMPTY_CART);
    setCartNotes([]);
  }, [guard]);

  const patchCustomer = useCallback((patch: Partial<Omit<Customer, 'id' | 'email' | 'role'>>) => {
    setCustomer((c) => (c ? { ...c, ...patch } : c));
  }, []);

  const refreshCustomer = useCallback(async () => {
    const me = await fetchMe();
    // 'unknown' (offline) says nothing about the session; a signed-out answer is
    // handled by the session-ended listener, never guessed here.
    if (!me || me === 'unknown') return;
    const known = Object.fromEntries(Object.entries(me).filter(([, v]) => v !== undefined)) as Partial<Customer>;
    setCustomer((c) => (c && c.id === me.id ? { ...c, ...known } : c));
  }, []);

  // Signed in on a phone that already allowed notifications: (re)register it
  // silently. Never asks — asking happens after an order or on an alert tap.
  const customerId = customer?.id;
  useEffect(() => {
    if (customerId) ensurePushRegistered();
  }, [customerId]);

  // A different person (or nobody) is now signed in: drop everything cached for
  // the previous one (orders, order details, updates…). Catalogue data simply
  // refetches. Without this, the next person to sign in on this phone could see
  // the previous customer's orders for up to a minute.
  const queryClient = useQueryClient();
  const lastCustomer = useRef<string | null | undefined>(undefined);
  const currentId = customer === undefined ? undefined : customer?.id ?? null;
  useEffect(() => {
    if (shouldClearCustomerCache(lastCustomer.current, currentId)) queryClient.clear();
    if (currentId !== undefined) lastCustomer.current = currentId;
  }, [currentId, queryClient]);

  // Saved items follow the account: signed in → the account's wishlist (the
  // phone's hearts are merged up once); signed out → this phone's list.
  useEffect(() => {
    if (currentId !== undefined) void setSavedAccount(currentId);
  }, [currentId]);

  /** Every cart write returns the new server cart, so state is never guessed. */
  const run = useCallback(async (action: () => Promise<Cart>) => {
    setCartBusy(true);
    const write = guard.startWrite();
    try {
      const next = await action();
      if (write.accept()) { setCart(next); setCartError(false); }
    } finally {
      write.done();
      setCartBusy(false);
    }
  }, [guard]);

  const addItem = useCallback(
    (productId: string, quantity = 1, variantId?: string | null) => run(() => apiAdd(productId, quantity, variantId)),
    [run],
  );

  const setQuantity = useCallback(
    (productId: string, quantity: number, variantId?: string | null) =>
      run(() => (quantity < 1 ? apiRemove(productId, variantId) : apiUpdate(productId, quantity, variantId))),
    [run],
  );

  const removeItem = useCallback(
    (productId: string, variantId?: string | null) => run(() => apiRemove(productId, variantId)),
    [run],
  );

  const clearCart = useCallback(() => run(() => apiClear()), [run]);

  const applyCoupon = useCallback(async (code: string) => {
    setCartBusy(true);
    const write = guard.startWrite();
    try {
      const res = await apiApplyCoupon(code);
      if (write.accept()) { setCart(res.cart); setCartError(false); }
      return { discountApplied: res.discountApplied, message: res.message };
    } finally {
      write.done();
      setCartBusy(false);
    }
  }, [guard]);

  const removeCoupon = useCallback(() => run(() => apiRemoveCoupon()), [run]);

  // Every change is written once the saved list has been read. Remembering the
  // car is a convenience, never a blocker: a failed write is ignored.
  useEffect(() => {
    if (!vehiclesLoaded) return;
    SecureStore.setItemAsync(VEHICLES_KEY, serializeVehicles(vehicles)).catch(() => {});
  }, [vehicles, vehiclesLoaded]);

  const saveGarage = useCallback((next: Garage | null) => {
    setVehicles((now) => (next ? addVehicle(now, next) : now.active ? removeVehicle(now, now.active) : now));
  }, []);
  const selectGarage = useCallback((v: Garage) => setVehicles((now) => selectVehicle(now, vehicleKey(v))), []);
  const removeGarage = useCallback((v: Garage) => setVehicles((now) => removeVehicle(now, vehicleKey(v))), []);
  const garage = useMemo(() => activeVehicle(vehicles), [vehicles]);

  const value = useMemo<AppState>(
    () => ({
      customer, signIn, signUp, signInWithGoogle, signInWithApple, signOut, deleteAccount, patchCustomer, refreshCustomer,
      cart, cartBusy, cartError, cartNotes, dismissCartNotes, refreshCart, addItem, setQuantity, removeItem, clearCart, applyCoupon, removeCoupon,
      garage, garages: vehicles.list, saveGarage, selectGarage, removeGarage,
    }),
    [customer, signIn, signUp, signInWithGoogle, signInWithApple, signOut, deleteAccount, patchCustomer, refreshCustomer, cart, cartBusy, cartError, cartNotes, dismissCartNotes, refreshCart, addItem, setQuantity, removeItem, clearCart, applyCoupon, removeCoupon, garage, vehicles.list, saveGarage, selectGarage, removeGarage],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
