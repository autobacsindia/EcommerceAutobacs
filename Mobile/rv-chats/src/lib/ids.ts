import * as Crypto from 'expo-crypto';

/** A fresh client id for an idempotent send (the server's 8–64 [A-Za-z0-9_-] rule). */
export function newClientId(): string {
  return Crypto.randomUUID();
}
