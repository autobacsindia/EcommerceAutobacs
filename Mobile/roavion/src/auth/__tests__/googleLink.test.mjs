/** "Continue with Google": the start address and reading the link back. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { googleStartUrl, parseGoogleReturn, googleErrorMessage, isGoogleReturnPath, GOOGLE_RETURN_URL } from '../googleLink.ts';

const CODE = 'a'.repeat(64);

test('start address names this app and carries only the challenge', () => {
  const url = new URL(googleStartUrl('https://api.example/api/v1/', 'abc-_123'));
  assert.equal(url.pathname, '/api/v1/auth/google/app/start');
  assert.deepEqual([...url.searchParams.entries()], [['client', 'roavion'], ['challenge', 'abc-_123']]);
});

test('a good return gives the code', () => {
  assert.deepEqual(parseGoogleReturn(`${GOOGLE_RETURN_URL}?code=${CODE}`), { ok: true, code: CODE });
  assert.deepEqual(parseGoogleReturn(`${GOOGLE_RETURN_URL}?code=${CODE}#x`), { ok: true, code: CODE });
});

test('an error return gives the reason', () => {
  assert.deepEqual(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=not_verified`), { ok: false, error: 'not_verified' });
  assert.deepEqual(parseGoogleReturn(`${GOOGLE_RETURN_URL}?error=cancelled`), { ok: false, error: 'cancelled' });
});

test('anything else is refused: other apps, junk codes, junk errors, non-text', () => {
  for (const bad of [
    `autobacsteam://auth/google?code=${CODE}`,
    `roavion://auth/googleX?code=${CODE}`,
    `roavion://auth/google/extra?code=${CODE}`,
    `${GOOGLE_RETURN_URL}?code=short`,
    `${GOOGLE_RETURN_URL}?code=${'Z'.repeat(64)}`,
    `${GOOGLE_RETURN_URL}?error=<script>`,
    GOOGLE_RETURN_URL,
    '', null, undefined, 42,
  ]) {
    assert.deepEqual(parseGoogleReturn(bad), { ok: false, error: 'bad_link' }, String(bad));
  }
});

test('every reason has one plain sentence, unknown ones too', () => {
  for (const reason of ['not_verified', 'not_allowed', 'cancelled', 'google_failed', 'bad_link', 'something_new']) {
    const text = googleErrorMessage(reason);
    assert.ok(text.length > 10 && text.endsWith('.'), reason);
  }
  assert.notEqual(googleErrorMessage('cancelled'), googleErrorMessage('google_failed'));
});

test('the router is told the Google return is not a screen', () => {
  for (const yes of ['auth/google', '/auth/google', 'roavion://auth/google?code=1', 'auth/google?error=cancelled']) assert.equal(isGoogleReturnPath(yes), true, yes);
  for (const no of ['auth/googles', 'product/auth/google', '/login', '', null]) assert.equal(isGoogleReturnPath(no), false, String(no));
});
