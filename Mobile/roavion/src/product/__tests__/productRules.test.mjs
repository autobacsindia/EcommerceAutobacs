/** Product-page rules: sale clock, charged price, share link, waiting list, recently viewed, brand. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickerScrollY, effectivePrice, saleCountdown, countdownText, showEmi, productShareUrl, shareTitle,
  isValidIndianMobile, waitlistPhone, pushRecent, parseRecent, RECENT_LIMIT, toBrandDetails,
} from '../productRules.ts';

const NOW = Date.parse('2026-12-19T12:00:00Z');

test('a sale that has ended is charged at the M.R.P., as the server does', () => {
  const p = { price: 800, originalPrice: 1000, saleEndsAt: new Date(NOW).toISOString() };
  assert.equal(effectivePrice(p, NOW), 1000);
  assert.equal(effectivePrice(p, NOW - 1), 800);
  assert.equal(effectivePrice({ price: 800, originalPrice: 1000 }, NOW), 800);
  // An M.R.P. at or below the price never raises it.
  assert.equal(effectivePrice({ price: 800, originalPrice: 700, saleEndsAt: '2000-01-01T00:00:00Z' }, NOW), 800);
});

test('the countdown stops at the end and reads like the website', () => {
  assert.equal(saleCountdown(null, NOW), null);
  assert.equal(saleCountdown(new Date(NOW).toISOString(), NOW), null);
  const c = saleCountdown(new Date(NOW + (2 * 86400 + 4 * 3600 + 11 * 60 + 9) * 1000).toISOString(), NOW);
  assert.deepEqual(c, { days: 2, hours: 4, minutes: 11, seconds: 9 });
  assert.equal(countdownText(c), '2d 04h 11m 09s');
  assert.equal(countdownText({ days: 0, hours: 0, minutes: 5, seconds: 3 }), '00h 05m 03s');
});

test('EMI is only mentioned from ₹3,000', () => {
  assert.equal(showEmi(2999), false);
  assert.equal(showEmi(3000), true);
  assert.equal(showEmi(null), false);
});

test('share link matches the website URL', () => {
  assert.equal(productShareUrl('bushranger-awning'), 'https://autobacsindia.com/products/bushranger-awning');
  assert.equal(productShareUrl('a b'), 'https://autobacsindia.com/products/a%20b');
  assert.equal(shareTitle(' Hard Lid '), 'Hard Lid | Autobacs India');
});

test('waiting-list phone: Indian mobiles only, sent as +91', () => {
  assert.equal(isValidIndianMobile('98765 43210'), true);
  assert.equal(isValidIndianMobile('+91 98765 43210'), true);
  assert.equal(isValidIndianMobile('09876543210'), true);
  assert.equal(isValidIndianMobile('12345 67890'), false);
  assert.equal(isValidIndianMobile('1239876543210'), false);
  assert.equal(waitlistPhone('+91 98765-43210'), '+919876543210');
});

test('recently viewed: newest first, no repeats, real ids only, capped', () => {
  const id = (n) => n.toString(16).padStart(24, '0');
  let list = [];
  for (let i = 1; i <= RECENT_LIMIT + 3; i++) list = pushRecent(list, id(i));
  assert.equal(list.length, RECENT_LIMIT);
  assert.equal(list[0], id(RECENT_LIMIT + 3));
  list = pushRecent(list, id(10));
  assert.equal(list[0], id(10));
  assert.equal(new Set(list).size, list.length);
  assert.deepEqual(pushRecent([id(1)], 'not-an-id'), [id(1)]);
  assert.deepEqual(parseRecent('{"x":1}'), []);
  assert.deepEqual(parseRecent('broken'), []);
  assert.deepEqual(parseRecent(JSON.stringify([id(1), 'junk', 5])), [id(1)]);
});

test('brand header: a placeholder logo is no logo', () => {
  const b = toBrandDetails({ name: 'Bushranger', slug: 'bushranger', logo: 'https://via.placeholder.com/150?text=X', description: ' 4x4 gear ' }, 'x');
  assert.deepEqual(b, { name: 'Bushranger', slug: 'bushranger', logo: '', description: '4x4 gear' });
  assert.equal(toBrandDetails({ logo: 'https://img.autobacsindia.com/b.png' }, 'ARB').logo, 'https://img.autobacsindia.com/b.png');
  assert.equal(toBrandDetails(null, 'ARB').name, 'ARB');
});

test('"Choose colour" brings the picker out from under the top bar', () => {
  assert.equal(pickerScrollY(900, 80, 12), 808);
  assert.equal(pickerScrollY(50, 80, 12), 0);
});
