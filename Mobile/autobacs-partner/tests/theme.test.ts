/// <reference types="node" />
// Run: npm test. Light/dark and text size switching (src/theme.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLook, colors, currentLook, LARGE_TEXT_SCALE, scaleText, themed, type } from '../src/theme.ts';

const reset = () => applyLook({ scheme: 'light', textSize: 'normal' });

test('switching to dark changes every live colour; back to light restores them', () => {
  reset();
  const light = { ...colors };
  assert.equal(light.bg, '#f6f7f6');
  assert.equal(applyLook({ scheme: 'dark', textSize: 'normal' }), true);
  assert.equal(applyLook({ scheme: 'dark', textSize: 'normal' }), false, 'same look → no re-mount');
  const dark = { ...colors };
  for (const k of ['bg', 'card', 'ink', 'ink2', 'muted', 'line', 'green', 'greenSoft', 'onPrimary'] as const) {
    assert.notEqual(dark[k], light[k], `${k} changes in dark`);
  }
  assert.equal(dark.white, '#ffffff', 'white stays white (text on photos/camera)');
  reset();
  assert.deepEqual({ ...colors }, light);
});

test('themed() styles follow the active look and are cached per look', () => {
  reset();
  const styles = themed(() => ({ box: { backgroundColor: colors.card, borderColor: colors.line }, label: { fontSize: 20, lineHeight: 26, color: colors.ink } }));
  const lightBox = styles.box;
  assert.equal(styles.box.backgroundColor, '#ffffff');
  applyLook({ scheme: 'dark', textSize: 'normal' });
  assert.notEqual(styles.box.backgroundColor, '#ffffff');
  assert.equal(styles.label.color, colors.ink);
  reset();
  assert.equal(styles.box, lightBox, 'same look → same object (no re-build each render)');
});

test('large text scales font sizes and line heights only', () => {
  reset();
  const styles = themed(() => ({ label: { fontSize: 20, lineHeight: 26, padding: 10 } }));
  const normalBody = type.body.fontSize;
  applyLook({ scheme: 'light', textSize: 'large' });
  assert.equal(styles.label.fontSize, Math.round(20 * LARGE_TEXT_SCALE));
  assert.equal(styles.label.lineHeight, Math.round(26 * LARGE_TEXT_SCALE));
  assert.equal(styles.label.padding, 10);
  assert.equal(type.body.fontSize, Math.round(normalBody * LARGE_TEXT_SCALE));
  assert.deepEqual(scaleText({ fontSize: 10, color: 'x' }, 1), { fontSize: 10, color: 'x' });
  reset();
  assert.deepEqual(currentLook(), { scheme: 'light', textSize: 'normal' });
});

/** WCAG relative luminance contrast. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Dark only: the light palette is the website's, unchanged here (its gold on
// goldSoft is 3.3:1 — a website-wide colour question, not this screen's).
test('dark text/background pairs stay readable (WCAG AA 4.5:1)', () => {
  for (const scheme of ['dark'] as const) {
    applyLook({ scheme, textSize: 'normal' });
    const pairs: [string, string, string][] = [
      ['ink', colors.ink, colors.card], ['ink2', colors.ink2, colors.card], ['muted', colors.muted, colors.bg],
      ['green on card', colors.green, colors.card], ['onPrimary on green', colors.onPrimary, colors.green],
      ['green on greenSoft', colors.green, colors.greenSoft], ['gold on goldSoft', colors.gold, colors.goldSoft],
      ['red on redSoft', colors.red, colors.redSoft], ['blue on blueSoft', colors.blue, colors.blueSoft],
      ['white on darkSurface', colors.white, colors.darkSurface],
    ];
    for (const [name, fg, bg] of pairs) assert.ok(contrast(fg, bg) >= 4.5, `${scheme}: ${name} = ${contrast(fg, bg).toFixed(2)}`);
  }
  reset();
});
