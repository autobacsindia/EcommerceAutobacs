/**
 * Autobacs Partner design tokens. Light (website-matched) is the default; dark
 * is the supplier's choice in Settings → Appearance. Same light palette as the
 * customer app (Mobile/roavion/src/theme.ts) and the website; copied, not
 * imported, because each app ships alone. Screens import from here; no screen
 * hard-codes a hex.
 *
 * How the switch works (no half-dark screens):
 *   - `colors`, `type` and `elevation` are LIVE: every property is a getter that
 *     reads the active palette / text size. Code that reads them while rendering
 *     always gets the current value.
 *   - Screen styles are made with `themed(() => ({ ... }))` instead of
 *     `StyleSheet.create`. It builds one stylesheet per look (light/dark ×
 *     normal/large text) on first use and hands out the active one.
 *   - `applyLook()` changes the active look; the root layout then re-mounts the
 *     screens (src/settings/ThemeRoot.tsx) so every screen renders again with it.
 *   - Never copy a colour into a module-level constant: it would freeze the
 *     look the app started with. Read `colors.x` where you render.
 *
 * Pure (no runtime react-native import) so tests/theme.test.ts covers it.
 */
import type { StyleSheet } from 'react-native';

export type Scheme = 'light' | 'dark';
export type TextSize = 'normal' | 'large';

const lightPalette = {
  green: '#0a5c33',
  greenDeep: '#084a29',
  greenOnDark: '#228a57',
  greenSoft: '#e7f3ec',
  greenFaint: '#f2f8f4',
  ink: '#0f1111',
  ink2: '#333838',
  muted: '#5f6363',
  steel: '#707070',
  chrome: '#c4c4c4',
  line: '#dfe3e2',
  page: '#f6f7f6',
  white: '#ffffff',
  gold: '#b7791f',
  goldSoft: '#fdf3e1',
  red: '#cc0c39',
  redSoft: '#fbe9ee',
  blue: '#1d4f91',
  blueSoft: '#e8eff8',
};

export type Palette = typeof lightPalette;

/**
 * Dark: every text/background pair keeps WCAG AA (≥ 4.5:1) — checked in
 * tests/theme.test.ts. Green is lighter so it reads on a dark page, so text ON
 * green turns dark (`onPrimary`), the Material dark-theme convention.
 */
const darkPalette: Palette = {
  green: '#41b07a',
  greenDeep: '#349466',
  greenOnDark: '#4fbf88',
  greenSoft: '#173322',
  greenFaint: '#121f18',
  ink: '#eef1f0',
  ink2: '#cdd3d1',
  muted: '#9aa3a0',
  steel: '#8a9390',
  chrome: '#6b7471',
  line: '#2c3331',
  page: '#0f1312',
  // Stays white: text and icons on photos, the camera and the dark scrim.
  white: '#ffffff',
  gold: '#e0a54a',
  goldSoft: '#33270f',
  red: '#ff6b85',
  redSoft: '#3a1620',
  blue: '#8db4ec',
  blueSoft: '#162338',
};

function semantic(p: Palette, scheme: Scheme) {
  return {
    ...p,
    bg: p.page,
    card: scheme === 'dark' ? '#181d1c' : p.white,
    primary: p.green,
    /** Text and icons on a green (primary) background. */
    onPrimary: scheme === 'dark' ? '#06140d' : p.white,
    /** Always-dark panels (camera, offline pill, scanner sheet) with white text. */
    darkSurface: scheme === 'dark' ? '#232a28' : p.ink,
    scrim: 'rgba(15,17,17,0.45)',
  };
}

export type Colors = ReturnType<typeof semantic>;

const LOOKS: Record<Scheme, Colors> = { light: semantic(lightPalette, 'light'), dark: semantic(darkPalette, 'dark') };
/** Large text multiplies every font size and line height by this. */
export const LARGE_TEXT_SCALE = 1.15;

let active: { scheme: Scheme; textSize: TextSize } = { scheme: 'light', textSize: 'normal' };

/** The look screens render with now. */
export function currentLook(): { scheme: Scheme; textSize: TextSize } {
  return active;
}

/** Change the look. Returns true when it changed (the caller then re-mounts the screens). */
export function applyLook(next: { scheme: Scheme; textSize: TextSize }): boolean {
  if (next.scheme === active.scheme && next.textSize === active.textSize) return false;
  active = { scheme: next.scheme, textSize: next.textSize };
  return true;
}

/** An object whose every property reads from `pick()` at the moment it is read. */
function live<T extends object>(pick: () => T): T {
  const out = {} as T;
  for (const key of Object.keys(pick()) as (keyof T)[]) {
    Object.defineProperty(out, key, { enumerable: true, get: () => pick()[key] });
  }
  return Object.freeze(out);
}

/** The active palette (live — see the header). */
export const colors: Colors = live(() => LOOKS[active.scheme]);
export const palette: Palette = colors;

export const radius = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 } as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Weight by FAMILY — Android ignores fontWeight on custom fonts. */
export const font = {
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  bold: 'DMSans_700Bold',
  heading: 'Montserrat_700Bold',
  extrabold: 'Montserrat_800ExtraBold',
} as const;

/** fontSize / lineHeight (and only those) times the text-size scale, rounded. */
export function scaleText<T>(style: T, scale: number): T {
  if (scale === 1 || !style || typeof style !== 'object') return style;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(style as Record<string, unknown>)) {
    out[k] = (k === 'fontSize' || k === 'lineHeight') && typeof v === 'number' ? Math.round(v * scale) : v;
  }
  return out as T;
}

const textScale = () => (active.textSize === 'large' ? LARGE_TEXT_SCALE : 1);

function typeFor(c: Colors) {
  return {
    display: { fontFamily: font.extrabold, fontSize: 28, lineHeight: 34, letterSpacing: -0.4, color: c.ink },
    h1: { fontFamily: font.heading, fontSize: 22, lineHeight: 28, color: c.ink },
    h2: { fontFamily: font.heading, fontSize: 17, lineHeight: 23, color: c.ink },
    body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22, color: c.ink2 },
    bodyBold: { fontFamily: font.bold, fontSize: 15, lineHeight: 22, color: c.ink },
    small: { fontFamily: font.regular, fontSize: 13, lineHeight: 18, color: c.muted },
    label: { fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: c.ink2 },
    caption: { fontFamily: font.medium, fontSize: 12, lineHeight: 16, color: c.muted },
    overline: { fontFamily: font.bold, fontSize: 11, lineHeight: 14, letterSpacing: 1.6, color: c.green },
  };
}
type TypeScale = ReturnType<typeof typeFor>;

const memo = <T,>(make: () => T) => {
  const cache = new Map<string, T>();
  return () => {
    const key = `${active.scheme}:${active.textSize}`;
    let v = cache.get(key);
    if (!v) {
      v = make();
      cache.set(key, v);
    }
    return v;
  };
};

const activeType = memo(() => {
  const t = typeFor(LOOKS[active.scheme]);
  const s = textScale();
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, scaleText(v, s)])) as TypeScale;
});

/** Text styles for the active look and text size (live). */
export const type: TypeScale = live(activeType);

const activeElevation = memo(() => {
  // A soft shadow disappears on a dark page; a hairline border would be the
  // usual fix, but cards already draw one — keep shadows, slightly stronger.
  const dark = active.scheme === 'dark';
  const shadow = dark ? '#000000' : lightPalette.ink;
  return {
    e1: { shadowColor: shadow, shadowOpacity: dark ? 0.3 : 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
    e2: { shadowColor: shadow, shadowOpacity: dark ? 0.4 : 0.1, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
  };
});
export const elevation = live(activeElevation);

/**
 * `StyleSheet.create` for themed screens: `make` reads `colors` / `type`, and is
 * run once per look. Font sizes inside are scaled for Large text.
 */
type StyleInput = Parameters<typeof StyleSheet.create>[0];
export function themed<T extends StyleInput>(make: () => T): Readonly<T> {
  const build = memo(() => {
    const raw = make();
    const s = textScale();
    const scaled = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, scaleText(v, s)])) as T;
    // StyleSheet.create only validates in development and returns the object as
    // is; skipping it keeps this module free of react-native at runtime.
    return Object.freeze(scaled);
  });
  return new Proxy({} as T, {
    get: (_t, key) => (build() as Record<string | symbol, unknown>)[key],
    has: (_t, key) => key in build(),
    ownKeys: () => Reflect.ownKeys(build()),
    getOwnPropertyDescriptor: (_t, key) => {
      const v = (build() as Record<string | symbol, unknown>)[key];
      return v === undefined ? undefined : { value: v, enumerable: true, configurable: true };
    },
  });
}
