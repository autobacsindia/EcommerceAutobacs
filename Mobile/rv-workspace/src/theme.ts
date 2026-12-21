/**
 * RV Workspace design tokens. Light, website-matched, is the default (the owner
 * likes the website look); dark is an opt-in in Settings (2026-12-11). Matches
 * the approved mockup (hr-mockups.html, 2026-11-22) and the other Autobacs apps.
 * Screens import from here; no screen hard-codes a hex.
 *
 * The palette is picked ONCE, while this file loads, from the saved setting —
 * every screen builds its styles from it at import time. Changing the look
 * restarts the app (src/settings/restart.ts), so no screen is ever half-dark.
 */
import { Appearance } from 'react-native';
import { resolveScheme, TEXT_SCALE, type Scheme } from './settings/prefs';
import { startupPrefs } from './settings/store';

const light = {
  green: '#0a5c33',
  greenDeep: '#084a29',
  greenOnDark: '#3fbf7f',
  /** The fresh accent: progress ring, the name in the greeting, active marks. */
  greenBright: '#2fb457',
  greenLime: '#8fe07a',
  greenSoft: '#e6f4ea',
  /** Home hero (the only dark surface besides the camera). */
  heroTop: '#06301f',
  heroMid: '#0b4a2e',
  heroBottom: '#12603b',
  ink: '#0f1111',
  ink2: '#333838',
  muted: '#5a6360',
  line: '#e3e7e5',
  page: '#f4f7f5',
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
  /** Cards and sheets. (`white` is for text and icons ON a coloured surface — it stays white in dark.) */
  surface: '#ffffff',
  /** A recessed track: board columns, segmented-control backgrounds. */
  track: '#eceff0',
  /** An unread row. */
  unread: '#f6fbf8',
  /** "High" priority. */
  orange: '#d97706',
  purple: '#5b3fa3',
  purpleSoft: '#efe9fb',
  /** Toasts and banners: a dark pill with white text, in either look. */
  snack: '#0f1111',
};

type Palette = { [K in keyof typeof light]: string };

/** Same keys, dark surfaces; the brand greens are lifted so they read on a dark page. */
const dark: Palette = {
  green: '#34a86b',
  greenDeep: '#25854f',
  greenOnDark: '#3fbf7f',
  greenBright: '#2fb457',
  greenLime: '#8fe07a',
  greenSoft: '#173a2a',
  heroTop: '#06301f',
  heroMid: '#0b4a2e',
  heroBottom: '#12603b',
  ink: '#eef2f0',
  ink2: '#cdd5d1',
  muted: '#98a69f',
  line: '#2b3531',
  page: '#0e1311',
  white: '#ffffff',
  warn: '#e8a94f',
  warnSoft: '#3a2c14',
  bad: '#f0625a',
  badSoft: '#3f1b19',
  info: '#86aef2',
  infoSoft: '#1a2740',
  cam: '#1b2220',
  camText: '#c9d2ce',
  surface: '#172019',
  track: '#1d2622',
  unread: '#14261d',
  orange: '#f0a04b',
  purple: '#b9a3f0',
  purpleSoft: '#2a2140',
  snack: '#2a3430',
};

export const PALETTES: Record<Scheme, Palette> = { light, dark };

/** The look this run of the app uses. */
export const scheme: Scheme = resolveScheme(startupPrefs.theme, Appearance.getColorScheme());

export const palette: Palette = PALETTES[scheme];

export const colors = {
  ...palette,
  bg: palette.page,
  card: palette.surface,
  primary: palette.green,
  onPrimary: palette.white,
} as const;

/**
 * The sales calendar's colours, one set per kind (the same as RV web): `main` for dots and
 * stripes, `soft` with `ink` text on it for chips.
 */
const calendarLight = {
  green: { main: '#0a6b3b', soft: '#e2f3e9', ink: '#075030' },
  orange: { main: '#b45309', soft: '#fdeeda', ink: '#8a3c05' },
  blue: { main: '#1f55b0', soft: '#e6eefb', ink: '#1a4690' },
  purple: { main: '#6340bd', soft: '#eee8fb', ink: '#50319e' },
  teal: { main: '#0b6b7a', soft: '#def2f5', ink: '#085460' },
  grey: { main: '#4b5563', soft: '#eceef1', ink: '#374151' },
};
const calendarDark: typeof calendarLight = {
  green: { main: '#34a86b', soft: '#173a2a', ink: '#8fe0b3' },
  orange: { main: '#f0a04b', soft: '#3a2714', ink: '#f7c48c' },
  blue: { main: '#6f9cf0', soft: '#1a2740', ink: '#b3ccfa' },
  purple: { main: '#a68bf0', soft: '#2a2140', ink: '#d2c4fa' },
  teal: { main: '#3fb0c2', soft: '#12323a', ink: '#9fdfea' },
  grey: { main: '#98a6b5', soft: '#26302f', ink: '#cdd5dd' },
};
export const calendarColors = scheme === 'dark' ? calendarDark : calendarLight;

export const radius = { sm: 10, md: 14, lg: 20, xl: 24, pill: 999 } as const;

/** Colour runs for LinearGradient (expo-linear-gradient). */
export const gradients = {
  hero: [palette.heroTop, palette.heroMid, palette.heroBottom],
  primary: [palette.green, palette.greenDeep],
  ring: [palette.greenBright, palette.greenLime],
} as const;

/** Soft lift instead of hairline borders: cards float a little above the page. */
export const shadow = {
  card: { shadowColor: '#0b3d2a', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
  raised: { shadowColor: '#0b3d2a', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 7 },
} as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Weight by FAMILY — Android ignores fontWeight on custom fonts. */
export const font = {
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  bold: 'DMSans_700Bold',
  heading: 'Montserrat_700Bold',
  extrabold: 'Montserrat_800ExtraBold',
} as const;

const k = TEXT_SCALE[startupPrefs.textSize];
const sized = (fontSize: number, lineHeight: number) => ({ fontSize: Math.round(fontSize * k * 2) / 2, lineHeight: Math.round(lineHeight * k) });

export const type = {
  clock: { fontFamily: font.extrabold, ...sized(40, 44), letterSpacing: -0.8, color: colors.ink },
  h1: { fontFamily: font.heading, ...sized(22, 28), color: colors.ink },
  h2: { fontFamily: font.heading, ...sized(17, 23), color: colors.ink },
  body: { fontFamily: font.regular, ...sized(15, 21), color: colors.ink2 },
  bodyBold: { fontFamily: font.bold, ...sized(15, 21), color: colors.ink },
  small: { fontFamily: font.regular, ...sized(13, 18), color: colors.muted },
  label: { fontFamily: font.bold, ...sized(13, 18), color: colors.ink },
  caption: { fontFamily: font.medium, ...sized(11.5, 15), color: colors.muted },
} as const;

/** Status-bar icons for a plain page: dark icons on the light page, light on the dark one. */
export const statusBarStyle: 'light' | 'dark' = scheme === 'dark' ? 'light' : 'dark';
