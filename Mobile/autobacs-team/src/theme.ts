/**
 * RV Team design tokens. Light (website-matched) is the default — the owner
 * likes the website look — and Dark is a choice in Settings.
 *
 * `colors` and `type` are LIVE objects: applyTheme() rewrites their values in
 * place and the app root re-mounts every screen (keyed on the theme), so a
 * screen that reads `colors.ink` while rendering always gets the current
 * theme. A style sheet built once at import time would keep the old colours —
 * build those with themed() so applyTheme() rebuilds them too.
 *
 * `palette` stays the fixed light palette, for the few things that are always
 * light (the street map inside a web view).
 */
export const palette = {
  green: '#0a5c33',
  greenDeep: '#084a29',
  greenOnDark: '#3fbf7f',
  greenSoft: '#e7f3ec',
  /** Unread row wash — a whisper of green. */
  greenTint: '#f7fbf9',
  ink: '#0f1111',
  ink2: '#333838',
  muted: '#5a6360',
  line: '#e3e7e5',
  page: '#f3f5f4',
  /** Text and icons ON a coloured fill (green button, dark banner). White in both themes. */
  white: '#ffffff',
  warn: '#9a5b00',
  warnSoft: '#fff4e0',
  bad: '#b42318',
  badSoft: '#fdecea',
  info: '#1f4f99',
  infoSoft: '#e8effb',
  /** Face-check camera screen only (the camera preview needs a dark surround). */
  cam: '#1b2220',
  camText: '#c9d2ce',
} as const;

export type ColorName = keyof typeof palette | 'bg' | 'card' | 'primary' | 'onPrimary' | 'toast';
export type Colors = Record<ColorName, string>;
export type Scheme = 'light' | 'dark';

export const lightColors: Colors = {
  ...palette,
  bg: palette.page,
  card: palette.white,
  primary: palette.green,
  onPrimary: palette.white,
  /** Dark pill banners (offline, "new version ready"). */
  toast: palette.ink,
};

/** Dark: deep green-black surfaces, light text, a brighter green so links read. */
export const darkColors: Colors = {
  green: '#2f9e64',
  greenDeep: '#23804f',
  greenOnDark: '#5fd39a',
  greenSoft: '#173524',
  greenTint: '#132019',
  ink: '#eef2f0',
  ink2: '#cdd5d1',
  muted: '#98a49f',
  line: '#2a3431',
  page: '#0e1211',
  white: '#ffffff',
  warn: '#f0b257',
  warnSoft: '#3a2a10',
  bad: '#ff8a7f',
  badSoft: '#3a1714',
  info: '#8fb3f0',
  infoSoft: '#16233a',
  cam: palette.cam,
  camText: palette.camText,
  bg: '#0e1211',
  card: '#171d1b',
  primary: '#2f9e64',
  onPrimary: palette.white,
  toast: '#2a3431',
};

export const colors: Colors = { ...lightColors };

export const radius = { sm: 8, md: 12, lg: 16, xl: 18, pill: 999 } as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Weight by FAMILY — Android ignores fontWeight on custom fonts. */
export const font = {
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  bold: 'DMSans_700Bold',
  heading: 'Montserrat_700Bold',
  extrabold: 'Montserrat_800ExtraBold',
} as const;

/** Text size choice in Settings: how much bigger "Large" is. */
export const LARGE_TEXT_SCALE = 1.15;

type TextStyle = { fontFamily: string; fontSize: number; lineHeight: number; color: string; letterSpacing?: number };
type TypeName = 'clock' | 'h1' | 'h2' | 'body' | 'bodyBold' | 'small' | 'label' | 'caption';

function buildType(c: Colors, scale: number): Record<TypeName, TextStyle> {
  const t = (fontFamily: string, size: number, line: number, color: string, letterSpacing?: number): TextStyle => ({
    fontFamily,
    fontSize: Math.round(size * scale * 2) / 2,
    lineHeight: Math.round(line * scale),
    color,
    ...(letterSpacing !== undefined ? { letterSpacing } : {}),
  });
  return {
    clock: t(font.extrabold, 40, 44, c.ink, -0.8),
    h1: t(font.heading, 20, 26, c.ink),
    h2: t(font.heading, 16, 22, c.ink),
    body: t(font.regular, 15, 21, c.ink2),
    bodyBold: t(font.bold, 15, 21, c.ink),
    small: t(font.regular, 13, 18, c.muted),
    label: t(font.bold, 13, 18, c.ink),
    caption: t(font.medium, 11.5, 15, c.muted),
  };
}

export const type: Record<TypeName, TextStyle> = buildType(lightColors, 1);

// ── live theme ───────────────────────────────────────────────────────────────

const sheets: { target: Record<string, unknown>; build: () => Record<string, unknown> }[] = [];

/**
 * A style sheet that follows the theme: `const s = themed(() => StyleSheet.create({...}))`.
 * The factory reads `colors`, and applyTheme() runs it again.
 */
export function themed<T extends Record<string, unknown>>(build: () => T): T {
  const target = { ...build() };
  sheets.push({ target, build });
  return target as T;
}

let current: { scheme: Scheme; textScale: number } = { scheme: 'light', textScale: 1 };

export const currentTheme = () => current;

/** Switch every token (and every themed() sheet) to this theme. */
export function applyTheme(scheme: Scheme, textScale = 1): void {
  current = { scheme, textScale };
  Object.assign(colors, scheme === 'dark' ? darkColors : lightColors);
  Object.assign(type, buildType(colors, textScale));
  for (const s of sheets) Object.assign(s.target, s.build());
}
