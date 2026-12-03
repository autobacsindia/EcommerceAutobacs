/**
 * Several staff accounts on one phone, Telegram-style.
 *
 * The account in use keeps its session exactly where it always was (the http
 * client's own SecureStore entry). The others wait here, each in its own
 * SecureStore entry (`rv-chats.acct.<userId>`: the phone's Keychain / Keystore,
 * encrypted and tied to this device), plus one small list of who they are
 * (name, photo) for the switcher. Nothing here is ever sent anywhere.
 *
 * Switching = put the current session aside, take the chosen one out. Tokens
 * keep refreshing only for the account in use; a parked account whose session
 * expired (or was signed out from the website) simply asks for its password
 * again when chosen.
 */
import { Platform } from 'react-native';
import type { TokenPair } from '../api/http';

export const MAX_ACCOUNTS = 3;

export type SavedAccount = { userId: string; name: string; avatarUrl?: string | null };

export type Vault = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  del: (key: string) => Promise<void>;
};

const LIST_KEY = 'rv-chats.accounts';
const ID = /^[a-f\d]{24}$/i;
const tokenKey = (userId: string) => `rv-chats.acct.${userId}`;

function defaultVault(): Vault {
  if (Platform.OS === 'web') {
    return {
      get: async (k) => globalThis.localStorage?.getItem(k) ?? null,
      set: async (k, v) => globalThis.localStorage?.setItem(k, v),
      del: async (k) => globalThis.localStorage?.removeItem(k),
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
  return { get: (k) => SecureStore.getItemAsync(k), set: (k, v) => SecureStore.setItemAsync(k, v), del: (k) => SecureStore.deleteItemAsync(k) };
}

let vault: Vault | null = null;
const store = () => (vault ??= defaultVault());

/** Tests only. */
export function setVault(v: Vault | null): void {
  vault = v;
}

/** Only well-formed entries, no repeats, at most MAX_ACCOUNTS. */
export function cleanAccounts(raw: unknown): SavedAccount[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedAccount[] = [];
  for (const a of raw) {
    const r = a as Partial<SavedAccount> | null;
    if (!r || typeof r.userId !== 'string' || !ID.test(r.userId) || out.some((x) => x.userId === r.userId)) continue;
    out.push({ userId: r.userId, name: typeof r.name === 'string' && r.name ? r.name.slice(0, 80) : 'Staff account', avatarUrl: typeof r.avatarUrl === 'string' ? r.avatarUrl : null });
    if (out.length >= MAX_ACCOUNTS) break;
  }
  return out;
}

export async function listAccounts(): Promise<SavedAccount[]> {
  try {
    const raw = await store().get(LIST_KEY);
    return cleanAccounts(raw ? JSON.parse(raw) : []);
  } catch {
    return [];
  }
}

async function saveList(list: SavedAccount[]): Promise<void> {
  await store().set(LIST_KEY, JSON.stringify(cleanAccounts(list)));
}

/** Add or refresh an account in the switcher list (newest details win; order kept). */
export async function rememberAccount(a: SavedAccount): Promise<SavedAccount[]> {
  const list = await listAccounts();
  const i = list.findIndex((x) => x.userId === a.userId);
  const same = i >= 0 && list[i].name === (a.name || list[i].name) && (list[i].avatarUrl ?? null) === (a.avatarUrl ?? list[i].avatarUrl ?? null);
  if (same) return list; // nothing new: no Keychain write
  const next = i >= 0 ? list.map((x, j) => (j === i ? { ...x, ...a, name: a.name || x.name } : x)) : [...list, a];
  if (next.length > MAX_ACCOUNTS) throw new Error(`You can keep up to ${MAX_ACCOUNTS} accounts on this phone.`);
  await saveList(next);
  return next;
}

/** Put an account's session aside (it is not the one in use any more). */
export async function park(userId: string, pair: TokenPair): Promise<void> {
  if (!ID.test(userId) || (!pair.accessToken && !pair.refreshToken)) return;
  await store().set(tokenKey(userId), JSON.stringify(pair));
}

/** Take a parked session out (it becomes the one in use); null if there is none. */
export async function unpark(userId: string): Promise<TokenPair | null> {
  if (!ID.test(userId)) return null;
  try {
    const raw = await store().get(tokenKey(userId));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<TokenPair>;
    await store().del(tokenKey(userId));
    if (!p.accessToken && !p.refreshToken) return null;
    return { accessToken: p.accessToken ?? null, refreshToken: p.refreshToken ?? null, signedIn: true };
  } catch {
    return null;
  }
}

/** Forget an account completely on this phone (its parked session too). */
export async function forgetAccount(userId: string): Promise<SavedAccount[]> {
  const next = (await listAccounts()).filter((a) => a.userId !== userId);
  await saveList(next);
  if (ID.test(userId)) await store().del(tokenKey(userId)).catch(() => {});
  return next;
}

/** Is this account's session parked here (so switching to it needs no password)? */
export async function hasParked(userId: string): Promise<boolean> {
  if (!ID.test(userId)) return false;
  return !!(await store().get(tokenKey(userId)).catch(() => null));
}
