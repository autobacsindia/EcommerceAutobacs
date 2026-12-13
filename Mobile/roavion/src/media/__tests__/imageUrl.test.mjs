import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LADDER, pickWidth, sizedImageUrl } from '../imageUrl.ts';

const H = 'img.autobacsindia.com';
const ORIG = 'https://img.autobacsindia.com/autobacs/products/6b1ce464/f4d6b84a.png';

test('ladder matches the backend and website (variants.js / imageLoader.ts)', () => {
  assert.deepEqual([...LADDER], [128, 256, 384, 640, 960, 1280, 1920]);
});

test('pickWidth rounds up to the next rung, clamps, and survives junk', () => {
  assert.equal(pickWidth(1), 128);
  assert.equal(pickWidth(384), 384);
  assert.equal(pickWidth(385), 640);
  assert.equal(pickWidth(5000), 1920);
  assert.equal(pickWidth(NaN), 128);
  assert.equal(pickWidth(-4), 128);
});

test('CDN originals become extensionless variant URLs at the covering width', () => {
  assert.equal(sizedImageUrl(ORIG, 300, H), 'https://img.autobacsindia.com/variants/autobacs/products/6b1ce464/f4d6b84a/w384');
  assert.equal(sizedImageUrl(ORIG, 900, H), 'https://img.autobacsindia.com/variants/autobacs/products/6b1ce464/f4d6b84a/w960');
});

test('an existing variant is left alone (no double rewrite)', () => {
  const v = 'https://img.autobacsindia.com/variants/autobacs/products/abc/w640';
  assert.equal(sizedImageUrl(v, 100, H), v);
});

test('cloudinary gets one transform, never two', () => {
  const c = 'https://res.cloudinary.com/demo/image/upload/v123/autobacs/p.png';
  const once = sizedImageUrl(c, 200, H);
  assert.equal(once, 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,c_limit,w_256/v123/autobacs/p.png');
  assert.equal(sizedImageUrl(once, 200, H), once);
});

test('other hosts, bad input and empty values pass through without throwing', () => {
  assert.equal(sizedImageUrl('https://example.com/a.jpg', 300, H), 'https://example.com/a.jpg');
  assert.equal(sizedImageUrl('not a url', 300, H), 'not a url');
  assert.equal(sizedImageUrl('', 300, H), '');
  assert.equal(sizedImageUrl(null, 300, H), '');
  assert.equal(sizedImageUrl(undefined, 300, H), '');
});
