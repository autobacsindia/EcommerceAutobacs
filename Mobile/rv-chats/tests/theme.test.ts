import { Appearance } from 'react-native';
import type { SettingsBackend } from '../src/settings/settings';

const disk = (json: string | null): SettingsBackend => ({ readSync: () => json, write: async () => {} });

/** Loads theme.ts as a fresh app start would, with these saved settings and this phone scheme. */
function startWith(saved: object | null, phone: 'light' | 'dark' | null = 'light') {
  let mod!: typeof import('../src/theme');
  jest.isolateModules(() => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue(phone);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../src/settings/settings').__resetSettingsForTests(disk(saved ? JSON.stringify(saved) : null));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../src/theme');
  });
  return mod;
}

afterEach(() => jest.restoreAllMocks());

describe('theme switch', () => {
  it('first start (nothing saved) is light, even on a dark phone', () => {
    const t = startWith(null, 'dark');
    expect(t.scheme).toBe('light');
    expect(t.colors.bg).toBe(t.lightPalette.page);
  });

  it('Dark gives the dark palette on every token', () => {
    const t = startWith({ theme: 'dark' });
    expect(t.scheme).toBe('dark');
    expect(t.colors.surface).toBe(t.darkPalette.surface);
    expect(t.colors.card).toBe(t.darkPalette.surface);
    expect(t.colors.ink).toBe(t.darkPalette.ink);
  });

  it('Same as phone follows the phone at start-up', () => {
    expect(startWith({ theme: 'system' }, 'dark').scheme).toBe('dark');
    expect(startWith({ theme: 'system' }, 'light').scheme).toBe('light');
    expect(startWith({ theme: 'system' }, null).scheme).toBe('light');
  });

  it('resolveScheme', () => {
    const { resolveScheme } = startWith(null);
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
    expect(resolveScheme('system', 'dark')).toBe('dark');
  });

  it('both palettes define every token (no half-dark screen from a missing colour)', () => {
    const { lightPalette, darkPalette } = startWith(null);
    expect(Object.keys(darkPalette).sort()).toEqual(Object.keys(lightPalette).sort());
  });

  it('text on a white fill stays white, and dark text/surfaces really are dark', () => {
    const { darkPalette, lightPalette } = startWith(null);
    expect(darkPalette.white).toBe('#ffffff');
    expect(lightPalette.white).toBe('#ffffff');
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    expect(lum(darkPalette.surface)).toBeLessThan(0.15); // rough brightness, not gamma-corrected
    expect(lum(darkPalette.page)).toBeLessThan(0.1);
    expect(lum(darkPalette.ink)).toBeGreaterThan(0.7);
    // message text stays readable on both bubbles
    expect(lum(darkPalette.ink) - lum(darkPalette.bubbleMine)).toBeGreaterThan(0.5);
    expect(lum(darkPalette.ink) - lum(darkPalette.bubbleTheirs)).toBeGreaterThan(0.5);
  });
});
