/**
 * Dark staff panel: every colour step is defined, and every pair is readable.
 *
 * panelDarkInk.test.ts reads class names, so it only sees an ink and a tint
 * written on the SAME element. The GTM "No sale closed" box had them on two
 * (`bg-amber-50` on the box, `text-amber-950` on the words inside) and shipped
 * as dark brown on dark brown. This file does not care who sits on what: it
 * computes WCAG contrast from the colour values themselves, for each ink a panel
 * may put on each surface. The status ramps themselves live in globals.css, shared
 * with the shop (components/theme/storeContrast.test.ts measures them there).
 */
import { contrast, failures, tokens } from '@/components/theme/contrastTestKit';

const FAMILIES = ['red', 'rose', 'pink', 'fuchsia', 'purple', 'violet', 'indigo', 'sky', 'cyan', 'teal', 'emerald', 'green', 'lime', 'yellow', 'amber', 'orange'];
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const TEXT = 4.5;
const UI = 3; // icons, field outlines, large text (WCAG 1.4.11)

const site = tokens('app/globals.css', "[data-theme='dark']");
const panel = { ...site, ...tokens('components/panel/panel.css', "[data-theme='dark'] .panel-theme") };
const THEMES = {
  panel: { t: panel, page: panel['pn-bg'] },
  tasks: (() => { const t = { ...panel, ...tokens('components/tasks/tasks.css', "[data-theme='dark'] .tk-theme") }; return { t, page: t['tk-card-bg'] }; })(),
  chat: (() => { const t = { ...panel, ...tokens('components/chat/chat.css', "[data-theme='dark'] .gc-theme") }; return { t, page: t['gc-card'] }; })(),
};

it('measures contrast the way WCAG does', () => {
  expect(contrast('#000', '#fff')).toBeCloseTo(21, 1);
  expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 1);
  expect(contrast('oklch(100% 0 0)', '#000000')).toBeCloseTo(21, 0);
  // The box in the owner's photo: Tailwind's amber-950 on the dark amber tint.
  expect(contrast('#461901', '#261d0e')).toBeLessThan(1.3);
});

it('every step of every colour family has a dark value', () => {
  const missing = [...FAMILIES, 'blue', 'gray'].flatMap((f) => STEPS.map((s) => `color-${f}-${s}`))
    .filter((k) => !panel[k]);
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
