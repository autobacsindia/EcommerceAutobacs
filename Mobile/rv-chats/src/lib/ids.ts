/**
 * Fresh client ids for idempotent sends.
 *
 * expo-crypto is loaded lazily: Expo Go on some phones does not ship its native
 * half, and a static import throws "Cannot find native module 'ExpoCrypto'" the
 * moment the chat hooks load, which takes down every chat screen.
 */
import { uuid } from 'expo';
import { hasNativeModule } from './nativeModule';

/** Last resort: RFC 4122 v4 from getRandomValues (or Math.random if even that is absent). */
export function jsUuidV4(): string {
  const b = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A fresh client id for an idempotent send: UUID v4, inside the server's 8–64 [A-Za-z0-9_-] rule. */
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
