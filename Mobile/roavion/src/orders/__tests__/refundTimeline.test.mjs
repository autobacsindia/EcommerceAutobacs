/** Refunds take 5–9 business days, everywhere (owner, 2026-12-30). Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DAYS = /\ba few (?:business|working|bank) days\b|(\d+)\s*(?:-|–|—|to)\s*(\d+)\s*(?:(?:business|working|bank|calendar)\s+)?days?\b/gi;

/** Day ranges near "refund" that are not 5–9. A bank returning a failed payment is not our refund. */
function wrongRefundTimes(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');
  return [...text.matchAll(DAYS)].filter((m) => {
    const around = text.slice(Math.max(0, m.index - 160), m.index + m[0].length + 60);
    return /refund/i.test(around) && !/bank returns it/i.test(around) && !(m[1] === '5' && m[2] === '9');
  }).map((m) => m[0]);
}

test('the check spots the old wording', () => {
  assert.equal(wrongRefundTimes('Refunds take 5–7 business days').length, 1);
  assert.equal(wrongRefundTimes('We have refunded you. It can take a few working days').length, 1);
  assert.deepEqual(wrongRefundTimes('Refunds take 5–9 business days'), []);
});

test('every refund time in the app is 5–9 business days', () => {
  const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length > 50);
  const wrong = files.flatMap((f) => wrongRefundTimes(fs.readFileSync(path.join(SRC, f), 'utf8')).map((t) => `${f}: ${t}`));
  assert.deepEqual(wrong, []);
});
