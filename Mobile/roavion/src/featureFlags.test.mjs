/**
 * Every product card asks "is Saved items on?". Only one place may ask the
 * server; when each card did, coming back to the app sent one request per card.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const body = (src, name) => {
  const from = src.indexOf(`export function ${name}(`);
  assert.notEqual(from, -1, `${name} is gone`);
  return src.slice(from, src.indexOf('\n}', from));
};

test('reading a switch never starts a request', () => {
  const src = read('./featureFlags.tsx');
  for (const name of ['useFeatureFlags', 'useFeature']) assert.doesNotMatch(body(src, name), /useQuery|fetchFeatureFlags|AppState/);
  assert.match(body(src, 'FeatureFlagsSync'), /useQuery\(/);
});

test('the one asker is mounted exactly once', () => {
  assert.equal(read('../app/_layout.tsx').split('<FeatureFlagsSync />').length - 1, 1);
});

test('checkout does not call a cart it could not load empty', () => {
  const src = read('../app/checkout.tsx');
  const empty = src.indexOf('title="Your cart is empty"');
  const guard = src.lastIndexOf('{cartError ? (', empty);
  assert.ok(guard > -1 && empty - guard < 700, 'the empty message must sit behind the cartError check');
});
