/**
 * Runs "Continue with Google" on the phone: makes the one-time secret, opens
 * the browser, and returns the code + secret to post to the server.
 * The plain logic lives in ./googleLink.ts.
 */
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { API_URL } from '../api/client';
import { GOOGLE_RETURN_URL, googleErrorMessage, googleStartUrl, parseGoogleReturn } from './googleLink';

const toBase64Url = (base64: string): string => base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return toBase64Url(btoa(bin));
};

/** The customer closed the browser or pressed back. Not an error worth a red message. */
export class GoogleSignInCancelled extends Error {}

/** Opens Google in the phone's browser. Resolves with what the server needs; throws a plain-sentence Error otherwise. */
export async function askGoogle(): Promise<{ code: string; verifier: string }> {
  const verifier = bytesToBase64Url(await Crypto.getRandomBytesAsync(48));
  const challenge = toBase64Url(
    await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }),
  );

  const result = await WebBrowser.openAuthSessionAsync(googleStartUrl(API_URL, challenge), GOOGLE_RETURN_URL);
  if (result.type !== 'success') throw new GoogleSignInCancelled(googleErrorMessage('cancelled'));
  const back = parseGoogleReturn(result.url);
  if (!back.ok) {
    if (back.error === 'cancelled') throw new GoogleSignInCancelled(googleErrorMessage('cancelled'));
    throw new Error(googleErrorMessage(back.error));
  }
  return { code: back.code, verifier };
}
