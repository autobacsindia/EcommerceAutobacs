import {
  GOOGLE_RETURN_URL,
  base64ToBase64Url,
  bytesToBase64Url,
  googleErrorMessage,
  googleStartUrl,
  parseGoogleReturn,
} from '../src/lib/googleSignIn';
import { redirectSystemPath } from '../app/+native-intent';
import { createStaffApi } from '../src/api/staff';
import type { Http } from '../src/api/http';

const CODE = 'a'.repeat(64);

// RFC 7636 appendix B: these bytes, this verifier, this challenge.
const RFC_BYTES = [
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91,
  88, 5, 88, 83, 132, 141, 121,
];
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('the secret and its challenge', () => {
  it('encodes bytes as base64url without padding', () => {
    expect(bytesToBase64Url(Uint8Array.from([]))).toBe('');
    expect(bytesToBase64Url(Uint8Array.from([255]))).toBe('_w');
    expect(bytesToBase64Url(Uint8Array.from([251, 239]))).toBe('--8');
    expect(bytesToBase64Url(Uint8Array.from([255, 255, 255]))).toBe('____');
    expect(bytesToBase64Url(Uint8Array.from([77, 97, 110, 121]))).toBe('TWFueQ');
  });

  it('a 32-byte secret is the 43 safe characters the server accepts', () => {
    const v = bytesToBase64Url(Uint8Array.from(RFC_BYTES));
    expect(v).toBe(RFC_VERIFIER);
    expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('turns the digest the phone returns into the challenge the server computes', () => {
    // SHA-256(RFC_VERIFIER) in standard base64, as expo-crypto returns it.
    expect(base64ToBase64Url('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM=')).toBe(RFC_CHALLENGE);
  });

  it('starts at our own server, never at Google directly', () => {
    expect(googleStartUrl('https://api.test/api/v1', 'abc-_')).toBe(
      'https://api.test/api/v1/auth/google/app/start?challenge=abc-_&client=rv-workspace',
    );
  });
});

describe('the link back from the server', () => {
  it('a well-formed code is a code', () => {
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?code=${CODE}`)).toEqual({ kind: 'code', code: CODE });
  });

  it('the server reasons pass through', () => {
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=cancelled`)).toEqual({ kind: 'error', reason: 'cancelled' });
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=not_staff`)).toEqual({ kind: 'error', reason: 'not_staff' });
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=not_verified`)).toEqual({ kind: 'error', reason: 'not_verified' });
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=google_failed`)).toEqual({ kind: 'error', reason: 'failed' });
  });

  it('anything else is a failure, never a sign-in', () => {
    const failed = { kind: 'error', reason: 'failed' };
    for (const url of [
      null,
      undefined,
      '',
      GOOGLE_RETURN_URL,
      `${GOOGLE_RETURN_URL}?code=short`,
      `${GOOGLE_RETURN_URL}?code=${CODE.toUpperCase()}`,
      `${GOOGLE_RETURN_URL}?error=something_new&code=${CODE}`,
      `otherapp://auth/google?code=${CODE}`,
      `https://evil.test/?next=${GOOGLE_RETURN_URL}?code=${CODE}`,
      `rvworkspace://auth/googleX?code=${CODE}`,
    ]) {
      expect(parseGoogleReturn(url)).toEqual(failed);
    }
  });

  it('says nothing when the person closed the sheet, and is plain otherwise', () => {
    expect(googleErrorMessage('cancelled')).toBeNull();
    expect(googleErrorMessage('not_staff')).toMatch(/email and password/);
    expect(googleErrorMessage('not_verified')).toMatch(/Google has not confirmed/);
    expect(googleErrorMessage('failed')).toMatch(/try again/);
  });
});

describe('the return link is not a screen', () => {
  it('sends it home and keeps the code out of the route', () => {
    for (const path of [
      `rvworkspace://auth/google?code=${CODE}`,
      `/auth/google?code=${CODE}`,
      `auth/google?error=cancelled`,
      'auth/google',
    ]) {
      expect(redirectSystemPath({ path, initial: true })).toBe('/');
    }
  });

  it('leaves every other link alone', () => {
    for (const path of ['/tasks/t102', 'rvworkspace://orders/5', '/auth/googleplex', '/']) {
      expect(redirectSystemPath({ path, initial: false })).toBe(path);
    }
  });
});

describe('finishing the sign-in', () => {
  function fakeHttp(reply: unknown) {
    const calls: { path: string; options: unknown }[] = [];
    const saved: unknown[] = [];
    const http = {
      request: async (path: string, options: unknown) => {
        calls.push({ path, options });
        if (reply instanceof Error) throw reply;
        return reply;
      },
      setTokens: async (pair: unknown) => void saved.push(pair),
    } as unknown as Http;
    return { http, calls, saved };
  }

  it('posts the code and the secret, then keeps the pair', async () => {
    const { http, calls, saved } = fakeHttp({ accessToken: 'at', refreshToken: 'rt' });
    await createStaffApi(http).loginWithGoogle(CODE, 'secret');
    expect(calls).toEqual([
      { path: '/auth/google/app/exchange', options: { method: 'POST', body: { code: CODE, verifier: 'secret' }, noAuthRetry: true } },
    ]);
    expect(saved).toEqual([{ accessToken: 'at', refreshToken: 'rt', signedIn: true }]);
  });

  it('a reply without a full token pair is not a sign-in', async () => {
    for (const reply of [{}, { accessToken: 'at' }, { refreshToken: 'rt' }]) {
      const { http, saved } = fakeHttp(reply);
      await expect(createStaffApi(http).loginWithGoogle(CODE, 'secret')).rejects.toThrow();
      expect(saved).toEqual([]);
    }
  });

  it('a refused code signs nobody in', async () => {
    const { http, saved } = fakeHttp(new Error('This Google sign-in has expired. Please try again.'));
    await expect(createStaffApi(http).loginWithGoogle(CODE, 'secret')).rejects.toThrow(/expired/);
    expect(saved).toEqual([]);
  });
});
