'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import type { AccountType, BusinessDetails, SignupAccountType } from '@/lib/accountType';
import apiClient from '@/lib/api';
import { SESSION_EXPIRED_EVENT, emitAuthLogin, emitAuthLogout } from '@/lib/api-client';
import {
  readAuthCache,
  writeAuthCache,
  clearAuthCache,
  type CachedAuth as StoredAuth,
} from '@/lib/authStorage';
import { API_ENDPOINTS, AUTH_ERROR_MESSAGES } from '@/lib/constants';
import { identifyUser, resetAnalytics, trackSignUp, trackLogin } from '@/lib/analytics';
import { loginFailCode, note } from '@/lib/journey/notes';
import type { StaffTeam } from '@/lib/staffTeams';
import { disablePush } from '@/lib/push';

export interface StaffProfile {
  team: StaffTeam;
  teamLabel: string;
  isHead: boolean;
  /** GTM only: 'head' | 'lead' | 'executive' | 'support' (null on other teams). */
  gtmRole?: 'head' | 'lead' | 'executive' | 'support' | null;
  /** "GTM head", "GTM lead", "Procurement head", "Member"… */
  roleLabel?: string | null;
  /** GTM head and leads: orders, payment links, quotations, customer decisions. */
  canSell?: boolean;
}

interface User {
  _id: string;
  name: string;
  email: string;
  role: 'customer' | 'staff' | 'admin';
  /** Team profile for staff (null for customers and admins). Drives the /team panel. */
  staff: StaffProfile | null;
  sessionVersion: number;
  isVerified: boolean;
  /** Cloudinary profile picture URL ('' when none uploaded). */
  avatarUrl: string;
  /** Company staff login name (null for everyone else). */
  username?: string | null;
  /** Business (B2B) = 'enterprise', personal (B2C) = 'individual'. Server-decided. */
  accountType: AccountType;
  /** A new Google/Facebook sign-up that has not answered "business or personal?" yet. */
  accountTypePending: boolean;
  /** Company details on a business account (or saved from a business checkout). */
  business: BusinessDetails | null;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  /** True when a session could not be refreshed and expired mid-use. Drives an
   *  inline "please sign in again" prompt instead of a forced redirect. */
  sessionExpired: boolean;
  /** Resolves with the signed-in user so the caller can route by role (staff → /team). */
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string, accountType?: SignupAccountType) => Promise<void>;
  logout: () => void;
  checkAuth: () => Promise<void>;
  /** Re-read the signed-in user from the server, skipping the cache — after a profile edit. */
  refreshUser: () => Promise<void>;
  hydrateFromExchange: (rawUser: any) => void;
  clearError: () => void;
  /** Dismiss the session-expired prompt (e.g. user chose to keep browsing as guest). */
  dismissSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Admin sessions are validated more frequently — a role change or ban must
// propagate quickly. Customer sessions tolerate slightly more staleness.
const CACHE_TTL: Record<string, number> = {
  admin:    60 * 1000,       // 60 seconds
  customer: 2 * 60 * 1000,  // 2 minutes
};
const DEFAULT_TTL = 60 * 1000;

// The `auth_check` localStorage key and its `{ user, sessionVersion, timestamp }`
// shape are owned by lib/authStorage — the single place api-client also reads to
// decide whether a 401 is a real (refreshable) session or a plain guest. These
// thin, typed wrappers keep the existing call sites unchanged.
type CachedAuth = StoredAuth<User>;
const readCache = (): CachedAuth | null => readAuthCache<User>();
const writeCache = (user: User | null, sessionVersion: number): void =>
  writeAuthCache(user, sessionVersion);
const clearCache = clearAuthCache;

function isCacheValid(cached: CachedAuth): boolean {
  const ttl = cached.user?.role
    ? (CACHE_TTL[cached.user.role] ?? DEFAULT_TTL)
    : DEFAULT_TTL;
  return Date.now() - cached.timestamp < ttl;
}

function normalizeUser(raw: any): User {
  // Backend may send `avatar` as a Cloudinary URL string or as the raw
  // { url, public_id } subdoc — accept either, plus a couple of legacy names.
  const a = raw.avatar ?? raw.avatarUrl ?? raw.image;
  const avatarUrl = typeof a === 'string' ? a : (a?.url ?? '');
  return {
    _id:            raw._id || raw.id,
    name:           raw.name,
    email:          raw.email,
    role:           raw.role,
    staff:          raw.staff ?? null,
    sessionVersion: raw.sessionVersion ?? 0,
    isVerified:     raw.isVerified ?? false,
    avatarUrl,
    username:       raw.username ?? null,
    accountType:    raw.accountType === 'enterprise' ? 'enterprise' : 'individual',
    accountTypePending: raw.accountTypePending === true,
    business:       raw.business ?? null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser]       = useState<User | null>(null);
  const [token, setToken]     = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Tracks the AbortController for the current synchronous auth fetch so it can
  // be cancelled on unmount or superseded by the isCheckingAuthRef guard.
  const checkAbortRef      = useRef<AbortController | null>(null);
  // Tracks the AbortController for the current background revalidation so rapid
  // navigation doesn't leave multiple concurrent revalidations in flight.
  const revalidateAbortRef = useRef<AbortController | null>(null);
  // Prevents re-entrant synchronous auth checks. A second concurrent call to
  // checkAuth returns early while the first is still awaiting the network.
  const isCheckingAuthRef  = useRef(false);

  useEffect(() => { setIsMounted(true); }, []);

  // Cancel any in-flight requests when the provider unmounts.
  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
      revalidateAbortRef.current?.abort();
    };
  }, []);

  // A session that could not be silently refreshed (30-day refresh token
  // expired or revoked) emits `auth:session-expired` from the api-client rather
  // than hard-redirecting. Clear local auth state and raise the inline prompt so
  // the user keeps their place instead of being bounced to /login.
  useEffect(() => {
    const onExpired = () => {
      apiClient.clearAuthToken();
      setUser(null);
      setToken(null);
      clearCache();
      resetAnalytics();
      setSessionExpired(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // Fetch fresh auth state from backend, update React state and cache.
  const fetchAndUpdateAuth = useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const response = await apiClient.get(API_ENDPOINTS.GET_ME, { signal }) as any;

      if (response.success && response.user) {
        const userData = normalizeUser(response.user);
        setUser(userData);
        setToken(null);
        writeCache(userData, userData.sessionVersion);
      } else {
        apiClient.clearAuthToken();
        setUser(null);
        setToken(null);
        writeCache(null, 0);
      }
    } catch (err: any) {
      // Request was intentionally cancelled — don't touch state.
      if (err.name === 'AbortError') return;

      const isRateLimitError = err.status === 429 ||
        (err.message && err.message.includes('Too many requests'));

      if (isRateLimitError) {
        // Under rate limiting, keep whatever is already in React state.
        // Do not update or clear cache — let it expire naturally.
        console.warn('[AuthContext] Rate limited on auth check — using existing state');
        return;
      }

      const isAuthError =
        err.status === 401 ||
        err.message === 'Unauthorized' ||
        (err.message && err.message.includes('token failed'));

      if (!isAuthError) {
        console.error('[AuthContext] Auth check failed:', err);
      }

      apiClient.clearAuthToken();
      setUser(null);
      setToken(null);
      writeCache(null, 0);
    }
  }, []);

  // Silently revalidate cached auth in the background.
  // If sessionVersion or role changed server-side, update React state immediately
  // without waiting for the cache TTL to expire.
  const revalidateInBackground = useCallback(async (cached: CachedAuth, signal?: AbortSignal): Promise<void> => {
    try {
      const response = await apiClient.get(API_ENDPOINTS.GET_ME, { signal }) as any;

      if (response.success && response.user) {
        const fresh = normalizeUser(response.user);
        const versionChanged = fresh.sessionVersion !== cached.sessionVersion;
        const roleChanged    = fresh.role !== cached.user?.role;

        if (versionChanged || roleChanged) {
          // Server-side change detected (ban, role change, force-logout).
          // Update React state immediately, don't wait for TTL.
          setUser(fresh);
        }
        // Always refresh the cached entry (and its timestamp) on a successful
        // check so the TTL actually resets. Otherwise a stale entry served via
        // stale-while-revalidate would stay "expired" forever and re-fetch on
        // every page load — the admin 60s TTL made this especially costly.
        writeCache(fresh, fresh.sessionVersion);
      } else {
        // No longer authenticated server-side — clear immediately.
        setUser(null);
        clearCache();
      }
    } catch {
      // Background check failed — keep serving cached state, it will expire normally.
    }
  }, []);

  const checkAuth = useCallback(async () => {
    const cached = readCache();

    // Stale-while-revalidate: a cached USER is served immediately — even once its
    // TTL has lapsed — so an authenticated user never flashes the signed-out
    // avatar/href while we re-check. This matters most for admins, whose TTL is
    // only 60s: without this they'd blank to "Sign In" on nearly every full page
    // load until GET /me returned, then "suddenly" flip back to "My Account".
    // The background revalidation still clears state promptly if the session is
    // genuinely gone (logout elsewhere, ban, expiry).
    if (cached?.user) {
      setUser(cached.user);
      setToken(null);
      setIsLoading(false);

      // Cancel any previous background revalidation before starting a new one
      // so rapid navigation never leaves multiple revalidations racing.
      revalidateAbortRef.current?.abort();
      const controller = new AbortController();
      revalidateAbortRef.current = controller;
      revalidateInBackground(cached, controller.signal); // fire-and-forget
      return;
    }

    // A fresh cache entry that records "logged out" — trust it, skip the network.
    if (cached && isCacheValid(cached)) {
      setUser(null);
      setToken(null);
      setIsLoading(false);
      return;
    }

    // No usable cache (missing, or expired with no user) — full synchronous check.
    // Guard: if one is already in flight, skip rather than letting two fetches
    // race and potentially resolve out of order.
    if (isCheckingAuthRef.current) return;
    isCheckingAuthRef.current = true;

    // Cancel any previous sync fetch (e.g. from a prior navigation).
    checkAbortRef.current?.abort();
    const controller = new AbortController();
    checkAbortRef.current = controller;

    setIsLoading(true);
    try {
      await fetchAndUpdateAuth(controller.signal);
    } finally {
      isCheckingAuthRef.current = false;
      setIsLoading(false);
    }
  }, [fetchAndUpdateAuth, revalidateInBackground]);

  useEffect(() => {
    if (isMounted) {
      checkAuth();
    }
  }, [isMounted, checkAuth]);

  const login = useCallback(async (email: string, password: string) => {
    try {
      setIsLoading(true);
      setError(null);

      const response = await apiClient.post(API_ENDPOINTS.LOGIN, { email, password }) as any;

      if (response.success && response.user) {
        const userData = normalizeUser(response.user);
        setToken(null);
        setUser(userData);
        setSessionExpired(false);
        writeCache(userData, userData.sessionVersion);
        identifyUser({ id: userData._id });
        trackLogin('email');
        // Merge any guest (session) cart into this account. Fire-and-forget:
        // CartContext handles the merge + refresh so auth stays decoupled from cart.
        emitAuthLogin();
        return userData;
      } else {
        throw new Error(response.message || 'Login failed');
      }
    } catch (err: any) {
      let errorMessage = err.message || AUTH_ERROR_MESSAGES.GENERIC_AUTH_ERROR;
      note('login_fail', { r: loginFailCode(err) });

      if (err.status === 429 || errorMessage.includes('authentication attempts')) {
        const retryAfter = err.rateLimitInfo?.retryAfter || 900;
        errorMessage = AUTH_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED(Math.ceil(retryAfter / 60));
      } else if (errorMessage.includes('Invalid email or password')) {
        errorMessage = AUTH_ERROR_MESSAGES.INVALID_CREDENTIALS;
      }

      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const register = useCallback(async (name: string, email: string, password: string, accountType?: SignupAccountType) => {
    try {
      setIsLoading(true);
      setError(null);

      const response = await apiClient.post(API_ENDPOINTS.REGISTER, { name, email, password, ...(accountType ?? {}) }) as any;

      if (response.success && response.user) {
        const userData = normalizeUser(response.user);
        setToken(null);
        setUser(userData);
        writeCache(userData, userData.sessionVersion);
        identifyUser({ id: userData._id });
        trackSignUp('email');
        emitAuthLogin();
      } else {
        throw new Error(response.message || 'Registration failed');
      }
    } catch (err: any) {
      let errorMessage = err.message || AUTH_ERROR_MESSAGES.GENERIC_AUTH_ERROR;
      note('signup_fail', { r: loginFailCode(err) });

      if (err.status === 429 || errorMessage.includes('authentication attempts')) {
        const retryAfter = err.rateLimitInfo?.retryAfter || 900;
        errorMessage = AUTH_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED(Math.ceil(retryAfter / 60));
      } else if (errorMessage.includes('already exists')) {
        errorMessage = AUTH_ERROR_MESSAGES.ACCOUNT_EXISTS;
      }

      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      // Stop pop-ups on this device first (needs the session): a shared computer
      // must not keep getting this person's notifications. Never throws.
      await disablePush();
      await apiClient.post('/auth/logout', {});
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      apiClient.clearAuthToken();
      setUser(null);
      setToken(null);
      setError(null);
      // Clear cache so the next checkAuth doesn't restore the old session.
      clearCache();
      // ...and the client DATA cache with it. Without this the next account (or the
      // same browser as a guest) is served this user's cached per-user reads until
      // they age out — see AuthQuerySync.
      emitAuthLogout();
      resetAnalytics();
    }
  }, []);

  const clearError = useCallback(() => { setError(null); }, []);

  const dismissSessionExpired = useCallback(() => { setSessionExpired(false); }, []);

  // Hydrates auth state directly from data returned by the exchange-code endpoint,
  // avoiding an extra GET /me round-trip after social login.
  const hydrateFromExchange = useCallback((rawUser: any) => {
    const userData = normalizeUser(rawUser);
    setUser(userData);
    setToken(null);
    setIsLoading(false);
    setSessionExpired(false);
    writeCache(userData, userData.sessionVersion);
    // Social (Google) auth completed — tie events to the user and record the login.
    identifyUser({ id: userData._id });
    trackLogin('google');
    emitAuthLogin();
  }, []);

  const refreshUser = useCallback(() => fetchAndUpdateAuth(), [fetchAndUpdateAuth]);

  const value: AuthContextType = {
    user,
    token,
    isAuthenticated: !!user,
    isLoading,
    error,
    sessionExpired,
    login,
    register,
    logout,
    checkAuth,
    refreshUser,
    hydrateFromExchange,
    clearError,
    dismissSessionExpired,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export default AuthContext;
