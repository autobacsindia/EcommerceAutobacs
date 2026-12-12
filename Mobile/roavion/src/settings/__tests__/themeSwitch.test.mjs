/**
 * Theme switch — both colour sets are complete, readable, and on-brand.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildColors, buildSlideTones, forest, palette } from '../../themeColors.ts';

const light = buildColors('light');
const dark = buildColors('dark');

// Composite an rgba() over an opaque background, then WCAG relative luminance.
function rgb(c, over = [0, 0, 0]) {
  const m = c.match(/^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/);
  if (m) {
    const a = Number(m[4]);
    return [1, 2, 3].map((i, k) => Number(m[i]) * a + over[k] * (1 - a));
  }
  const h = c.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const lum = ([r, g, b]) => {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (fg, bg) => {
  const b = rgb(bg);
  const [x, y] = [lum(rgb(fg, b)), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test('both schemes define exactly the same tokens', () => {
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
});

test('light is the website palette; dark actually flips the surfaces and text', () => {
  assert.equal(light.card, palette.white);
  assert.equal(light.ink, palette.ink);
  for (const k of ['bg', 'card', 'screen', 'ink', 'muted', 'line', 'green']) assert.notEqual(dark[k], light[k], k);
});

test('fixed colours stay fixed: white text on green, carbon chrome, gold badge text', () => {
  for (const k of ['white', 'black', 'carbon', 'void', 'header', 'gold', 'onAccent', 'scrim']) assert.equal(dark[k], light[k], k);
});

test('body, muted and link text stay readable on cards and pages in both schemes (WCAG AA)', () => {
  for (const [name, c] of [['light', light], ['dark', dark]]) {
    for (const surface of ['card', 'bg', 'screen']) {
      assert.ok(contrast(c.ink, c[surface]) >= 7, `${name} ink on ${surface}`);
      assert.ok(contrast(c.muted, c[surface]) >= 4.5, `${name} muted on ${surface}`);
      assert.ok(contrast(c.green, c[surface]) >= 3, `${name} green on ${surface}`);
    }
    assert.ok(contrast(c.white, c.green) >= 3, `${name} white on green button`);
    assert.ok(contrast(c.onAccent, c.gold) >= 4.5, `${name} badge text on gold`);
    assert.ok(contrast(c.onInk, c.ink) >= 7, `${name} primary button text`);
    assert.ok(contrast(c.white, c.inverseSurface) >= 7, `${name} toast text`);
  }
});

test('error red is readable on dark cards', () => {
  assert.ok(contrast(dark.red, dark.card) >= 4.5);
});

test('every value is a hex or an rgba() — no named or stray colours', () => {
  for (const c of [light, dark]) for (const [k, v] of Object.entries(c)) assert.match(v, /^(#[0-9a-f]{6}|rgba\(\d+,\d+,\d+,[\d.]+\))$/, k);
});

test('dark hero slides never use the light washes', () => {
  const t = buildSlideTones('dark');
  assert.notEqual(t.light.from, palette.white);
  assert.notEqual(t.mint.from, palette.greenMint);
});

test('premium look: lime words and button read on every hero green, white on the forest band', () => {
  for (const tone of Object.values(buildSlideTones('light'))) {
    assert.ok(contrast(palette.lime, tone.from) >= 3, `lime on ${tone.from}`);
    assert.ok(contrast(palette.white, tone.to) >= 4.5, `white on ${tone.to}`);
  }
  assert.ok(contrast(palette.greenDeep, palette.lime) >= 4.5, 'button text on lime');
  assert.ok(contrast(palette.white, forest.top) >= 7, 'title on band');
  assert.ok(contrast(palette.white, forest.low) >= 4.5, 'icons on band foot');
});
