/**
 * The shop's colours, light and dark, with and without a festival: every pair a
 * component may put together has to be readable (WCAG AA — 4.5:1 for words, 3:1
 * for icons, outlines and controls).
 *
 * Why it exists: `--g` was used both as a button colour and as text. The Christmas
 * theme set it to one red chosen on a white page, so in dark mode the car-make
 * chips on the home page were dark red on black (2.4:1) — in every festival, on
 * every hover — and nothing failed. Colours are read from the stylesheets, so
 * changing a token below its target fails here, in CI, before it ships.
 *
 * For real pages (photos, gradients, hover) run scripts/contrast-audit.
 */
import fs from 'fs';
import path from 'path';
import { failures, tokens } from './contrastTestKit';

const STORE = 'components/home/store/store.css';
const TEXT = 4.5;
const UI = 3;
type Pair = [ink: string, surface: string, min: number];

const siteLight = { ...tokens('app/globals.css', ':root'), ...tokens('app/globals.css', '@theme') };
const siteDark = { ...siteLight, ...tokens('app/globals.css', "[data-theme='dark']") };
const festival = (style: string, dark: boolean) => {
  // Festival tints are the festival colour at a low alpha; the ink on them is measured on the card.
  const pick = (t: Record<string, string>) => Object.fromEntries(Object.entries(t).filter(([, v]) => v.startsWith('#')));
  return {
    ...pick(tokens(STORE, `.sh-header[data-fx-style='${style}']`)),
    ...(dark ? pick(tokens(STORE, `[data-theme='dark'] :is(.sh, .sh-header)[data-fx-style='${style}']`)) : {}),
  };
};
const storeLight = { ...siteLight, ...tokens(STORE, '.sh-theme') };
const storeDark = { ...siteDark, ...storeLight, ...tokens('app/globals.css', "[data-theme='dark']"), ...tokens(STORE, "[data-theme='dark'] .sh-theme") };

describe.each([['light', siteLight], ['dark', siteDark]] as const)('site tokens — %s', (theme, t) => {
  const surfaces = ['obsidian', 'obsidian-deep', 'obsidian-raised', 'background'];

  it('text, links and warnings read on every surface', () => {
    expect(failures(t, ['ink', 'ink-muted', 'gold', 'link', 'danger'].flatMap((ink) => surfaces.map((s): Pair => [ink, s, TEXT])))).toEqual([]);
  });

  it('a form field can be found', () => {
    expect(failures(t, ['field-line'].flatMap((l) => surfaces.map((s): Pair => [l, s, UI])))).toEqual([]);
  });

  it('white reads on a brand-green button, resting and hovered', () => {
    const fills = theme === 'dark' ? ['brand-fill', 'brand-fill-hover'] : ['gold'];
    expect(failures(t, fills.map((f): Pair => ['#ffffff', f, TEXT]))).toEqual([]);
  });
});

describe('site greys and status colours — dark', () => {
  const cards = ['white', 'obsidian', 'obsidian-raised', 'background'];
  it.each(['gray', 'slate', 'zinc', 'neutral'])('%s 400–900 are all used as small text', (f) => {
    expect(failures(siteDark, [400, 500, 600, 700, 800, 900].flatMap((n) => [...cards, `${f}-50`].map((s): Pair => [`${f}-${n}`, s, TEXT])))).toEqual([]);
  });
  it.each(['red', 'amber', 'yellow', 'orange', 'green', 'emerald', 'blue', 'sky'])('%s reads as text, on its tints and as a button', (f) => {
    expect(failures(siteDark, [
      ...[600, 700, 800, 900, 950].flatMap((n) => [...cards, `${f}-50`, `${f}-100`].map((s): Pair => [`${f}-${n}`, s, TEXT])),
      ...[600, 700].map((n): Pair => ['white', `${f}-${n}`, TEXT]),
      ...cards.map((s): Pair => [`${f}-500`, s, UI]),
    ])).toEqual([]);
  });
});

describe.each([
  ['light', storeLight],
  ['dark', storeDark],
  ['light, Christmas', { ...storeLight, ...festival('christmas', false) }],
  ['dark, Christmas', { ...storeDark, ...festival('christmas', true) }],
  ['light, Black Friday', { ...storeLight, ...festival('neon', false) }],
  ['dark, Black Friday', { ...storeDark, ...festival('neon', true) }],
])('store tokens — %s', (name, t) => {
  const surfaces = ['bg', 'card'];

  it('the brand colour as INK reads on cards, the page and its tints', () => {
    // A festival's own tints are translucent, so they are not opaque pairs to compute.
    const tints = name.includes(',') ? [] : ['g-50', 'g-100'];
    expect(failures(t, [...surfaces, ...tints].map((s): Pair => ['g-ink', s, TEXT]))).toEqual([]);
  });

  it('the brand colour as a SURFACE carries white, resting, hovered and pressed', () => {
    expect(failures(t, ['g', 'g-600', 'g-700'].map((s): Pair => ['#ffffff', s, TEXT]))).toEqual([]);
  });

  it('words, links and sale prices read', () => {
    expect(failures(t, ['ink', 'ink-2', 'muted', 'link', 'red-ink'].flatMap((i) => surfaces.map((s): Pair => [i, s, TEXT])))).toEqual([]);
    expect(failures(t, [['#ffffff', 'red', TEXT]])).toEqual([]);
  });

  it('a switched-off control looks off but can still be read, and its edge found', () => {
    expect(failures(t, [['off-ink', 'off-bg', TEXT], ['field-line', 'card', UI], ['field-line', 'bg', UI]])).toEqual([]);
  });
});

describe('store.css rules that once hid something', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'src', STORE), 'utf8');

  it("the banner's white button keeps its own hover: the shared one is as specific and turned it green on green", () => {
    expect(css).toMatch(/\.sh-theme \.sh-btn-primary:hover:not\(:disabled\) \{/);
    expect(css).toMatch(/\.sh-theme \.sh-slide-green \.sh-btn-primary:hover:not\(:disabled\) \{[^}]*color: var\(--g\)/);
  });

  it('the header gives way on upright tablets, so the search box keeps room to type', () => {
    expect(css).toMatch(/@media \(min-width: 769px\) and \(max-width: 1023px\) \{[^@]*\.sh-account \.sh-big \{ display: none; \}/);
  });
});

it('the "₹0 Delivery" photo ribbon carries white along the whole band', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
  const band = css.match(/\.zd-ribbon \{[^}]*linear-gradient\(90deg, ([^)]*)\)/)?.[1].split(', ') ?? [];
  expect(band.length).toBeGreaterThan(1);
  expect(failures({}, band.map((stop): Pair => ['#ffffff', stop, TEXT]))).toEqual([]);
});

it('blog articles and their comment form take the theme colours, never fixed ones', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
  // Code blocks are a dark panel in both themes, so they keep their own pair.
  const rules = (css.match(/^\.article-body[^{]*\{[^}]*\}/gm) ?? []).filter((r) => !r.startsWith('.article-body pre'));
  expect(rules.length).toBeGreaterThan(20);
  expect(rules.filter((r) => /#[0-9a-f]{3,8}\b/i.test(r))).toEqual([]);
  expect(css).not.toContain('.light-inputs');
});
