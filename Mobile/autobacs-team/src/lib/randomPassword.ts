/** A strong first password, from the phone's secure random numbers. Null when this build has none: HR then types one. */
import { hasNativeModule } from './nativeModule';
import { passwordFrom } from '../staff/logins';

export function makePassword(): string | null {
  try {
    if (hasNativeModule('ExpoCrypto')) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getRandomBytes } = require('expo-crypto') as typeof import('expo-crypto');
      return passwordFrom((n) => getRandomBytes(n));
    }
    const c = globalThis.crypto;
    return c?.getRandomValues ? passwordFrom((n) => c.getRandomValues(new Uint8Array(n))) : null;
  } catch {
    return null;
  }
}
