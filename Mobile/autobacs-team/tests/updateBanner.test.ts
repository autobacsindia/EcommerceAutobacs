/**
 * The "new version is ready" message used to float over every screen and
 * covered buttons at the bottom of forms. It must take its own space, on the
 * tabs only, while the check for a new version keeps running everywhere.
 */
declare const require: (m: string) => any;
declare const __dirname: string;
const { readFileSync } = require('fs');
const { join } = require('path');

const read = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');
const banner = read('src/updates/UpdateBanner.tsx');
const root = read('app/_layout.tsx');
const tabs = read('app/(tabs)/_layout.tsx');

test('the message never floats over a screen', () => {
  expect(banner).toContain('Restart now');
  expect(banner).not.toMatch(/position:\s*'absolute'/);
});

test('it is not drawn over every screen from the root layout', () => {
  expect(root).not.toContain('UpdateBanner');
  expect(root).not.toContain('Restart now');
});

test('it sits in the layout of the tabs', () => {
  expect(tabs).toMatch(/<Header \/>\s*\{route\.name === 'index' \? <UpdateBanner \/> : null\}/);
});

test('the check for a new version still runs from the root, once', () => {
  expect(root.match(/useOtaUpdateCheck\(\)/g)).toHaveLength(1);
  expect(banner).not.toContain('useOtaUpdateCheck');
});
