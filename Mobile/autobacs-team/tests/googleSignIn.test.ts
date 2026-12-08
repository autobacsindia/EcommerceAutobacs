import { createHrApi } from '../src/api/hr';
import { createHttp, type TokenPair, type TokenStore } from '../src/api/http';
import {
  GOOGLE_RETURN_URL, googleErrorMessage, googleStartUrl, isGoogleReturnPath, parseGoogleReturn,
} from '../src/auth/googleLink';

const CODE = 'a'.repeat(64);

describe('Google sign-in: the link parts', () => {
  test('start address carries the app name and only the challenge', () => {
    expect(googleStartUrl('https://api.test/api/v1/', 'abc-_123')).toBe(
      'https://api.test/api/v1/auth/google/app/start?client=autobacs-team&challenge=abc-_123',
    );
  });

  test('reads the one-time code from the return link', () => {
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?code=${CODE}`)).toEqual({ ok: true, code: CODE });
    expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?code=${CODE}#x`)).toEqual({ ok: true, code: CODE });
  });

  test('reads the reason when the server refused', () => {
    for (const e of ['not_staff', 'not_verified', 'cancelled', 'google_failed']) {
      expect(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=${e}`)).toEqual({ ok: false, error: e });
    }
  });

  test('anything else is a failure, never a code', () => {
    for (const bad of [
      null, undefined, 42, '', GOOGLE_RETURN_URL, `${GOOGLE_RETURN_URL}?code=short`, `${GOOGLE_RETURN_URL}?code=${'A'.repeat(64)}`,
      `https://evil.test/auth/google?code=${CODE}`, `otherapp://auth/google?code=${CODE}`, `${GOOGLE_RETURN_URL}evil?code=${CODE}`,
      `${GOOGLE_RETURN_URL}?error=<script>`,
    ]) {
      expect(parseGoogleReturn(bad)).toEqual({ ok: false, error: 'bad_link' });
    }
  });

  test('every reason has a plain sentence; unknown reasons get a safe one', () => {
    expect(googleErrorMessage('not_staff')).toMatch(/not a staff account/);
    expect(googleErrorMessage('not_verified')).toMatch(/not confirmed/);
    expect(googleErrorMessage('cancelled')).toMatch(/cancelled/);
    expect(googleErrorMessage('google_failed')).toMatch(/did not answer/);
    expect(googleErrorMessage('whatever')).toBe('Google sign-in did not finish. Please try again.');
  });

  test('the router is told the return link is not a screen', () => {
    for (const p of ['auth/google', '/auth/google', `auth/google?code=${CODE}`, `autobacsteam://auth/google?error=not_staff`]) {
      expect(isGoogleReturnPath(p)).toBe(true);
    }
    for (const p of ['', '/login', 'auth/googleplex', 'payslip/1', null, undefined]) expect(isGoogleReturnPath(p)).toBe(false);
  });
});

describe('Google sign-in: finishing with the server', () => {
  function harness(reply: { status: number; body: unknown }) {
    let saved: TokenPair = { accessToken: null, refreshToken: null, signedIn: false };
    const tokens: TokenStore = { load: async () => saved, save: async (p) => void (saved = p) };
    const calls: { path: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://api.test/api/v1', '');
      calls.push({ path, body: init.body as string | undefined });
      const r = path === '/csrf-token' ? { status: 200, body: { csrfToken: 't' } } : reply;
      const text = JSON.stringify(r.body);
      return { ok: r.status < 300, status: r.status, text: async () => text, json: async () => JSON.parse(text) } as Response;
    }) as unknown as typeof fetch;
    const http = createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens });
    const api = createHrApi({ http, isWeb: false, readFile: async () => new Uint8Array([1, 2, 3]), downloadPdf: async () => '', baseUrl: 'https://api.test/api/v1' });
    return { api, calls, saved: () => saved };
  }

  test('posts the code and the secret, then keeps the tokens', async () => {
    const h = harness({ status: 200, body: { success: true, user: { id: '1' }, accessToken: 'A', refreshToken: 'R' } });
    await h.api.loginWithGoogle(CODE, 'secret');
    const call = h.calls.find((c) => c.path === '/auth/google/app/exchange');
    expect(JSON.parse(call!.body!)).toEqual({ code: CODE, verifier: 'secret' });
    expect(h.saved()).toEqual({ accessToken: 'A', refreshToken: 'R', signedIn: true });
  });

  test('an answer with no tokens is NOT a sign-in', async () => {
    const h = harness({ status: 200, body: { success: true, user: { id: '1' } } });
    await expect(h.api.loginWithGoogle(CODE, 'secret')).rejects.toThrow(/did not finish/);
    expect(h.saved().signedIn).toBe(false);
  });

  test("a refusal shows the server's own words and signs nobody in", async () => {
    const h = harness({ status: 403, body: { success: false, code: 'NOT_STAFF', message: 'This Google account is not a staff account. Ask HR.' } });
    await expect(h.api.loginWithGoogle(CODE, 'secret')).rejects.toThrow('This Google account is not a staff account. Ask HR.');
    expect(h.saved().signedIn).toBe(false);
  });
});
