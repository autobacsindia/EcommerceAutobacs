/**
 * Festival offer display mirror. Runs the SAME case tables as the server that
 * charges (Back-end/server/tests/festivalOffer*.test.js) and the website, so the
 * price the app shows cannot drift from the price checkout charges. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  applyFestivalOffer, festivalPriceRange, resolveFestivalSetting, isOfferLive, msUntilOfferBoundary,
  tierPercentForPaise, totalSavingFromMrp, offerForShopper, offerLabel, saleEventName,
} from '../festivalOffer.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.resolve(here, '../../../../../Back-end/server/tests/fixtures');
const { cases } = JSON.parse(readFileSync(path.join(fixtures, 'festivalOfferCases.json'), 'utf8'));
const { cases: variantCases } = JSON.parse(readFileSync(path.join(fixtures, 'festivalVariantSettingCases.json'), 'utf8'));

// The server's ladder, as GET /festival-offer/active publishes it.
const TIERS = [
  { minPaise: 0, percent: 10 },
  { minPaise: 50_000_00, percent: 5 },
  { minPaise: 1_00_000_00 + 1, percent: 3 },
  { minPaise: 2_00_000_00 + 1, percent: 2 },
];

test('the shared case table is found', () => {
  assert.ok(cases.length > 10);
  assert.ok(variantCases.length > 3);
});

for (const c of cases) {
  test(`offer price: ${c.name}`, () => {
    const out = applyFestivalOffer({ unitPrice: c.unitPrice, setting: c.setting }, TIERS);
    if (c.expected === null) assert.equal(out, null);
    else assert.deepEqual(out, { code: 'diwali', ...c.expected });
  });
}

for (const c of variantCases) {
  test(`model setting: ${c.name}`, () => {
    assert.deepEqual(resolveFestivalSetting(c.product, c.variantId), c.expected);
  });
}

test('tier order from the server does not matter; an empty ladder is no offer', () => {
  assert.equal(tierPercentForPaise(50_000_00, [...TIERS].reverse()), 5);
  assert.equal(tierPercentForPaise(2_00_000_01, [...TIERS].reverse()), 2);
  assert.equal(applyFestivalOffer({ unitPrice: 40000 }, []), null);
});

test('range prices every model with its own setting', () => {
  const r = festivalPriceRange({
    price: 3060, priceMin: 3060, priceMax: 3300,
    variants: [{ _id: 'a', price: 3060 }, { _id: 'b', price: 3300 }],
    festivalOfferVariantSettings: [{ variantId: 'a', mode: 'none' }],
  }, TIERS);
  // b: 3300 − 10% = 2970 is now the cheapest; a stays 3060.
  assert.equal(r.min, 2970);
  assert.equal(r.max, 3060);
  assert.equal(r.anyOffer, true);
});

test('range without models but with model choices shows the normal range', () => {
  const r = festivalPriceRange({ priceMin: 1000, priceMax: 2000, festivalOfferVariantSettings: [{ variantId: 'x', mode: 'none' }] }, TIERS);
  assert.deepEqual(r, { min: 1000, max: 2000, minOffer: null, anyOffer: false });
});

test('you save counts the sale and the offer against the M.R.P.', () => {
  // M.R.P. ₹1,35,680, before the offer ₹75,000, 5% → ₹71,250 → saves ₹64,430.
  assert.equal(totalSavingFromMrp({ basePrice: 75000, discount: 3750 }, 135680), 64430);
  assert.equal(totalSavingFromMrp({ basePrice: 75000, discount: 3750 }, null), 3750);
});

test('the offer window runs on the phone clock (start inclusive, end exclusive)', () => {
  const NOW = Date.parse('2026-12-19T12:00:00Z');
  const offer = (o = {}) => ({ code: 'christmas', startsAt: null, endsAt: null, live: true, tiers: TIERS, ...o });
  assert.equal(isOfferLive(null, NOW), false);
  assert.equal(isOfferLive(offer({ startsAt: new Date(NOW + 1).toISOString() }), NOW), false);
  assert.equal(isOfferLive(offer({ endsAt: new Date(NOW).toISOString() }), NOW), false);
  assert.equal(isOfferLive(offer({ endsAt: new Date(NOW + 1).toISOString() }), NOW), true);
  assert.equal(msUntilOfferBoundary(offer({ startsAt: new Date(NOW - 1000).toISOString(), endsAt: new Date(NOW + 5000).toISOString() }), NOW), 5000);
  assert.equal(msUntilOfferBoundary(offer(), NOW), null);
});

test('business accounts never see an offer price', () => {
  const live = { code: 'christmas', startsAt: null, endsAt: null, live: true, tiers: TIERS };
  assert.equal(offerForShopper(live, { business: true }), null);
  assert.equal(offerForShopper(live, { business: false }), live);
  assert.equal(offerForShopper({ ...live, endsAt: '2000-01-01T00:00:00Z' }, { business: false }), null);
  assert.equal(offerForShopper({ ...live, tiers: undefined }, { business: false }), null);
});

test('offer words follow the live theme, Diwali otherwise', () => {
  assert.equal(offerLabel('christmas', true).name, 'Christmas offer');
  assert.equal(offerLabel('christmas', false).name, 'Diwali offer');
  assert.equal(offerLabel('unknown', true).before, 'Before Diwali');
  assert.equal(saleEventName('blackfriday'), 'Black Friday');
  assert.equal(saleEventName('diwali'), 'Festive');
  assert.equal(saleEventName(null), 'Festive');
});
