/**
 * Dark staff panel: every colour step is defined, and every pair is readable.
 *
 * panelDarkInk.test.ts reads class names, so it only sees an ink and a tint
 * written on the SAME element. The GTM "No sale closed" box had them on two
 * (`bg-amber-50` on the box, `text-amber-950` on the words inside) and shipped
 * as dark brown on dark brown. This file does not care who sits on what: it
 * computes WCAG contrast from the colour values themselves, for each ink a panel
 * may put on each surface.
 */
import fs from 'fs';
import path from 'path';

const SRC = path.join(__dirname, '..', '..');
const FAMILIES = ['red', 'rose', 'pink', 'fuchsia', 'purple', 'violet', 'indigo', 'sky', 'cyan', 'teal', 'emerald', 'green', 'lime', 'yellow', 'amber', 'orange'];
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const TEXT = 4.5;
const UI = 3; // icons, field outlines, large text (WCAG 1.4.11)

type Rgb = [number, number, number]; // linear light

function oklch(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const [x, y, z] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ].map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}

/** `#rgb`, `#rrggbb` or `oklch(L% C H)` → linear RGB. */
function parse(value: string): Rgb {
  const ok = value.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/);
  if (ok) return oklch(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]));
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (!hex) throw new Error(`Cannot read colour "${value}"`);
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(parse(a)), luminance(parse(b))].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/** The custom properties a rule sets. `selector` must be the last one before `{`. */
function tokens(file: string, selector: string): Record<string, string> {
  const css = fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} not found in ${file}`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const site = tokens('app/globals.css', "[data-theme='dark']");
const panel = { ...site, ...tokens('components/panel/panel.css', "[data-theme='dark'] .panel-theme") };
const THEMES = {
  panel: { t: panel, page: panel['pn-bg'] },
  tasks: (() => { const t = { ...panel, ...tokens('components/tasks/tasks.css', "[data-theme='dark'] .tk-theme") }; return { t, page: t['tk-card-bg'] }; })(),
  chat: (() => { const t = { ...panel, ...tokens('components/chat/chat.css', "[data-theme='dark'] .gc-theme") }; return { t, page: t['gc-card'] }; })(),
};

/** Every (ink, surface) pair under its minimum, as readable lines. */
function failures(t: Record<string, string>, pairs: [ink: string, surface: string, min: number][]): string[] {
  return pairs.flatMap(([ink, surface, min]) => {
    const value = (k: string) => t[k] ?? t[`color-${k}`] ?? (k.startsWith('#') ? k : `missing ${k}`);
    const r = contrast(value(ink), value(surface));
    return r >= min ? [] : [`${ink} on ${surface}: ${r.toFixed(2)}:1, needs ${min}:1`];
  });
}

it('measures contrast the way WCAG does', () => {
  expect(contrast('#000', '#fff')).toBeCloseTo(21, 1);
  expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 1);
  expect(contrast('oklch(100% 0 0)', '#000000')).toBeCloseTo(21, 0);
  // The box in the owner's photo: Tailwind's amber-950 on the dark amber tint.
  expect(contrast('#461901', '#261d0e')).toBeLessThan(1.3);
});

it('every step of every colour family has a dark value', () => {
  const missing = [...FAMILIES, 'blue', 'gray'].flatMap((f) => STEPS.map((s) => `color-${f}-${s}`))
    .filter((k) => !tokens('components/panel/panel.css', "[data-theme='dark'] .panel-theme")[k]);
  expect(missing).toEqual([]);
});

describe.each(Object.entries(THEMES))('dark %s theme', (_name, { t, page }) => {
  const cards = [page, 'white', 'gray-50'];

  it('grey text is readable on the page, cards and quiet fills', () => {
    expect(failures(t, [
      ...[400, 500, 600, 700, 800, 900].flatMap((s) => cards.map((c) => [`gray-${s}`, c, TEXT] as [string, string, number])),
      ...[500, 600, 700, 800, 900].flatMap((s) => ['gray-100'].map((c) => [`gray-${s}`, c, TEXT] as [string, string, number])),
      ...[600, 700, 800, 900].map((s) => [`gray-${s}`, 'gray-200', TEXT] as [string, string, number]),
    ])).toEqual([]);
  });

  it('a field outline shows on the card it sits on', () => {
    expect(failures(t, [['gray-300', 'white', UI]])).toEqual([]);
  });

  it.each([...FAMILIES, 'blue'])('%s: readable as text, on its tints and as a button', (f) => {
    expect(failures(t, [
      ...[600, 700, 800, 900, 950].flatMap((s) => [...cards, 'gray-100', `${f}-50`, `${f}-100`].map((c) => [`${f}-${s}`, c, TEXT] as [string, string, number])),
      ...[700, 800, 900, 950].map((s) => [`${f}-${s}`, `${f}-200`, TEXT] as [string, string, number]),
      ...cards.map((c) => [`${f}-500`, c, UI] as [string, string, number]),
      // `text-white` is the dark card colour here: it must read on every solid fill.
      ...[600, 700, 800, 900].map((s) => ['white', `${f}-${s}`, TEXT] as [string, string, number]),
    ])).toEqual([]);
  });
});
