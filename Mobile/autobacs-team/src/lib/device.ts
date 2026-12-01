/**
 * Per-install device id (sent with punches so HR can approve/revoke a phone)
 * and fresh client ids for idempotent writes.
 */
import { Platform } from 'react-native';
import { uuid } from 'expo';
import * as SecureStore from 'expo-secure-store';
import { hasNativeModule } from './nativeModule';

const KEY = 'autobacs-team.deviceId';
let cached: string | null = null;

/** Last resort: RFC 4122 v4 from getRandomValues (or Math.random if even that is absent). */
function jsUuidV4(): string {
  const b = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * UUID v4: 36 chars of [0-9a-f-], inside the server's 8–64 [A-Za-z0-9_-] rule.
 * expo-crypto is loaded lazily: Expo Go may not ship its native half, and a
 * static import would crash every screen at start-up.
 */
export function newClientId(): string {
  if (hasNativeModule('ExpoCrypto')) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();
    } catch {
      /* fall through */
    }
  }
  try {
    return uuid.v4();
  } catch {
    return jsUuidV4();
  }
}

export async function getDeviceId(): Promise<string> {
  if (cached) return cached;
  try {
    const stored =
      Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) ?? null : await SecureStore.getItemAsync(KEY);
    if (stored) return (cached = stored);
  } catch {
    /* fall through to a new id */
  }
  const id = newClientId();
  cached = id;
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, id);
    else await SecureStore.setItemAsync(KEY, id);
  } catch {
    /* in-memory for this launch */
  }
  return id;
}

export const platform = (): 'ios' | 'android' | 'web' =>
  Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';
