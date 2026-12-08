/**
 * Google sign-in, the phone part: make the secret, open the browser sheet,
 * wait for the link back. Returns the one-time code and the verifier for
 * staffApi.loginWithGoogle, or the reason there is none. See lib/googleSignIn.ts.
 */
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { API_URL } from '../api/client';
import {
  GOOGLE_RETURN_URL,
  base64ToBase64Url,
  bytesToBase64Url,
  googleStartUrl,
  parseGoogleReturn,
  type GoogleFailure,
} from '../lib/googleSignIn';

export type GoogleAttempt =
  | { ok: true; code: string; verifier: string }
  | { ok: false; reason: GoogleFailure };

export async function askGoogle(): Promise<GoogleAttempt> {
  const verifier = bytesToBase64Url(await Crypto.getRandomBytesAsync(32));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const result = await WebBrowser.openAuthSessionAsync(
    googleStartUrl(API_URL, base64ToBase64Url(digest)),
    GOOGLE_RETURN_URL,
  );
  // Closed with the X or the back button: the person changed their mind.
  if (result.type !== 'success') return { ok: false, reason: 'cancelled' };
  const back = parseGoogleReturn(result.url);
  return back.kind === 'code' ? { ok: true, code: back.code, verifier } : { ok: false, reason: back.reason };
}
