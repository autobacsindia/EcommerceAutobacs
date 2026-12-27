import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitText, MIN_TEXT, OS_TEXT_CAP, osTextFactor, screenTextScale } from '../textFit.ts';

test('text fits the screen: smaller on narrow phones, never larger than the design', () => {
  assert.equal(screenTextScale(320), 0.88);
  assert.equal(screenTextScale(360), 0.92);
  assert.equal(screenTextScale(280), 0.88);
  assert.equal(screenTextScale(800), 0.97);
  assert.ok(screenTextScale(393) > screenTextScale(360));
  assert.equal(screenTextScale(0), 0.95);
  assert.equal(screenTextScale(NaN), 0.95);
});

test('the phone font setting grows text by at most the cap', () => {
  for (const os of [0.85, 1, 1.1, 1.15, 1.3, 1.5, 2]) {
    const seen = osTextFactor(os) * os;
    assert.ok(seen <= OS_TEXT_CAP + 1e-9, `${os} → ${seen}`);
  }
  assert.equal(osTextFactor(1), 1);
  assert.equal(osTextFactor(0.85), 1); // a smaller setting is respected
  assert.equal(osTextFactor(NaN), 1);
});

test('small print keeps its size; bigger text shrinks to fit', () => {
  const o = { screen: 0.92, choice: 1, os: 1 };
  assert.equal(fitText(10, o), 10);
  assert.equal(fitText(11, o), MIN_TEXT);
  assert.equal(fitText(15, o), 14);
  assert.equal(fitText(22, o), 20);
});

test('Large is still larger than Normal', () => {
  for (const n of [10, 11, 13, 15, 22]) {
    assert.ok(fitText(n, { screen: 0.92, choice: 1.15, os: 1 }) > fitText(n, { screen: 0.92, choice: 1, os: 1 }));
  }
});
