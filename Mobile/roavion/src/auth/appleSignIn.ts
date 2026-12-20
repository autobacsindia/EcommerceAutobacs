/**
 * "Sign in with Apple" on the phone (iOS only). Apple's App Review rule 4.8:
 * an app that offers Google sign-in must also offer Sign in with Apple.
 *
 * iOS signs the person in with its own sheet (Face ID, no browser) and hands
 * back a token that Apple signed. We pass SHA-256 of a random nonce to Apple
 * and send the nonce itself to the server, which checks that they match, so a
 * token captured from another sign-in cannot be replayed.
 */
import { Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { applePersonName } from './appleRules';

export type AppleAnswer = {
  identityToken: string;
  nonce: string;
  authorizationCode: string | null;
  fullName?: { givenName?: string; familyName?: string };
};

const toBase64Url = (bytes: Uint8Array): string => {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Sign in with Apple exists only on iOS 13+. */
export async function appleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

/**
 * Opens Apple's sheet. Throws the native error as-is (check it with
 * isAppleCancel from ./appleRules), or a plain-sentence Error.
 */
export async function askApple(): Promise<AppleAnswer> {
  const nonce = toBase64Url(await Crypto.getRandomBytesAsync(32));
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
  const res = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
    nonce: hashed,
  });
  if (!res.identityToken) throw new Error('Apple sign-in did not finish. Please try again.');
  return {
    identityToken: res.identityToken,
    nonce,
    authorizationCode: res.authorizationCode ?? null,
    fullName: applePersonName(res.fullName),
  };
}
