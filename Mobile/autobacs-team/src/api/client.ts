/**
 * Wires the HTTP core (http.ts) to the phone: base URL from config, tokens in
 * SecureStore, PDF downloads through expo-file-system.
 *
 * Auth: the app signs in with the existing staff login (POST /auth/login, email
 * or company username) and sends `X-Client: autobacs-team`, so the server
 * answers with a Bearer pair in the body (no cookies). The pair lives in
 * SecureStore and goes out as `Authorization: Bearer`. A dead session ends in
 * a 401 → one refresh → Login screen.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { createHttp, type TokenPair, type TokenStore } from './http';
import { reportNetworkFailure, reportNetworkSuccess } from '../net/connectivity';

/**
 * The API base URL: `EXPO_PUBLIC_API_URL` (dev/staging) or `extra.apiUrl` in
 * app.json. No hard-coded fallback — a build without one fails loudly at
 * start-up rather than talking to the wrong server.
 */
function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  const fromConfig = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
  const url = (fromEnv || fromConfig || '').replace(/\/+$/, '');
  if (!url) throw new Error('RV Employee: set EXPO_PUBLIC_API_URL or expo.extra.apiUrl');
  // Release builds talk to https only; plain http only in dev or the "lan" test APK.
  const allowHttp = (Constants.expoConfig?.extra as { allowHttp?: boolean } | undefined)?.allowHttp === true;
  if (!url.startsWith('https://') && !__DEV__ && !allowHttp) {
    throw new Error(`RV Employee: the API URL must be https (got ${url})`);
  }
  return url;
}

export const API_URL = resolveApiUrl();

const KEY = 'autobacs-team.session';

/** SecureStore on the phone; localStorage on Expo web (a preview surface only). */
const secureTokens: TokenStore = {
  async load() {
    const raw =
      Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) ?? null : await SecureStore.getItemAsync(KEY);
    if (!raw) return { accessToken: null, refreshToken: null, signedIn: false };
    const p = JSON.parse(raw) as Partial<TokenPair>;
    return { accessToken: p.accessToken ?? null, refreshToken: p.refreshToken ?? null, signedIn: !!p.signedIn };
  },
  async save(pair) {
    const empty = !pair.signedIn && !pair.accessToken;
    if (Platform.OS === 'web') {
      if (empty) globalThis.localStorage?.removeItem(KEY);
      else globalThis.localStorage?.setItem(KEY, JSON.stringify(pair));
      return;
    }
    if (empty) await SecureStore.deleteItemAsync(KEY);
    else await SecureStore.setItemAsync(KEY, JSON.stringify(pair));
  },
};

let signedOutHandler: (() => void) | null = null;

/** The session provider registers this so a dead session returns to Login. */
export function setSignedOutHandler(fn: (() => void) | null): void {
  signedOutHandler = fn;
}

export const http = createHttp({
  baseUrl: API_URL,
  fetch: (...args) => fetch(...args),
  tokens: secureTokens,
  onSignedOut: () => signedOutHandler?.(),
  onReachability: (ok) => (ok ? reportNetworkSuccess() : reportNetworkFailure()),
});
