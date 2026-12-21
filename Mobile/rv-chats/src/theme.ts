/**
 * RV Chats design tokens. Light is the default and matches the website (the
 * owner rejected dark-only designs); Dark is an opt-in from Settings, and
 * "Same as phone" follows the phone when the app starts.
 *
 * Screens import `colors` from here; no screen hard-codes a hex. The palette is
 * chosen ONCE, before any screen's StyleSheet is made, from the settings saved
 * on the phone — so every screen is the same scheme (no half-dark screens). A
 * change of theme restarts the app (app/settings.tsx).
 *
 * Token meanings (both schemes have every key — tests/theme.test.ts checks):
 *   white    — always pure white: text and icons ON a green/red/dark fill
 *   surface  — cards, sheets, headers, inputs (white in light, dark grey in dark)
 *   ink/ink2/muted — text, strongest to softest
 *   tint     — a faint wash on a surface (quoted message, link card)
 *   track    — an empty progress bar / divider on a surface
 *   chip     — the floating date chip over the chat wallpaper
 */
import { Appearance } from 'react-native';
import { bootSettings, useSettings, type ThemeChoice, type Wallpaper } from './settings/settings';

export const lightPalette = {
  green: '#0a5c33',
  greenDeep: '#084a29',
  greenOnDark: '#3fbf7f',
  greenSoft: '#e7f3ec',
  /** Green TEXT (labels, links): brand green in light, lifted green in dark so small text stays readable. */
  greenText: '#0a5c33',
  /** Background of a muted unread badge / someone else's voice play button (white on top). */
  mutedBadge: '#5a6360',
  ink: '#0f1111',
  ink2: '#333838',
  muted: '#5a6360',
  line: '#e3e7e5',
  page: '#f3f5f4',
  white: '#ffffff',
  surface: '#ffffff',
  tint: 'rgba(15,17,17,0.05)',
  /** A quoted message inside a bubble, and the tint on a message you jumped to. */
  quoteBg: 'rgba(10,92,51,0.06)',
  jumpTint: 'rgba(10,92,51,0.14)',
  track: 'rgba(15,17,17,0.1)',
  chip: 'rgba(255,255,255,0.92)',
  /** Inline `code` text. */
  code: '#b4235a',
  backdrop: 'rgba(15,17,17,0.4)',
  /** Shadows: always black (a light "ink" shadow would glow in dark mode). */
  shadow: '#000000',
  warn: '#9a5b00',
  warnSoft: '#fff4e0',
  bad: '#b42318',
  badSoft: '#fdecea',
  info: '#1f4f99',
  infoSoft: '#e8effb',
  /** The ✓✓ "read" tick (WhatsApp's convention: blue = everyone has read it). */
  read: '#1a8ad4',
  /** Chat screens: WhatsApp-style warm wallpaper behind the bubbles, and the bubble colours. */
  chatBg: '#efeae2',
  bubbleMine: '#d9fdd3',
  bubbleTheirs: '#ffffff',
  /** Face-check camera screen only (the camera preview needs a dark surround). */
  cam: '#1b2220',
  camText: '#c9d2ce',
  /** The full-screen photo viewer: black in both schemes, with see-through bars. */
  viewer: '#000000',
  viewerBar: 'rgba(0,0,0,0.55)',
};

export type Palette = typeof lightPalette;

/** Dark: WhatsApp-like greys with the brand green lifted so it reads on dark. */
export const darkPalette: Palette = {
  green: '#1f8a55',
  greenDeep: '#18744a',
  greenOnDark: '#3fbf7f',
  greenSoft: '#173a28',
  greenText: '#3fbf7f',
  mutedBadge: '#4b5953',
  ink: '#e9edef',
  ink2: '#c9d1ce',
  muted: '#93a19b',
  line: '#2a3531',
  page: '#0d1512',
  white: '#ffffff',
  surface: '#17211d',
  tint: 'rgba(255,255,255,0.07)',
  quoteBg: 'rgba(31,138,85,0.18)',
  jumpTint: 'rgba(31,138,85,0.32)',
  track: 'rgba(255,255,255,0.16)',
  chip: 'rgba(30,42,37,0.92)',
  code: '#ff8fb3',
  backdrop: 'rgba(0,0,0,0.6)',
  shadow: '#000000',
  warn: '#f0b44c',
  warnSoft: '#3a2c10',
  bad: '#ff7b6e',
  badSoft: '#3b1a18',
  info: '#86aef0',
  infoSoft: '#16243b',
  read: '#53bdeb',
  chatBg: '#0b1411',
  bubbleMine: '#144d37',
  bubbleTheirs: '#1f2c27',
  cam: '#1b2220',
  camText: '#c9d2ce',
  /** The full-screen photo viewer: black in both schemes, with see-through bars. */
  viewer: '#000000',
  viewerBar: 'rgba(0,0,0,0.55)',
};

export type Scheme = 'light' | 'dark';

/** Chat wallpapers (Settings → Chats): soft plain colours the bubbles stay readable on. */
export const WALLPAPERS: Record<Wallpaper, Record<Scheme, string>> = {
  classic: { light: lightPalette.chatBg, dark: darkPalette.chatBg },
  mint: { light: '#dcebe1', dark: '#0d1f17' },
  sky: { light: '#dde8f2', dark: '#0d1722' },
  sand: { light: '#f3e6cf', dark: '#1d1810' },
  rose: { light: '#f2e0e2', dark: '#201316' },
  plain: { light: lightPalette.page, dark: '#000000' },
};

/** Light / Dark as chosen; "Same as phone" asks the phone (unknown → light). */
export function resolveScheme(choice: ThemeChoice, phone: string | null | undefined): Scheme {
  if (choice === 'dark') return 'dark';
  if (choice === 'system') return phone === 'dark' ? 'dark' : 'light';
  return 'light';
}

function bootScheme(): Scheme {
  try {
    return resolveScheme(bootSettings().theme, Appearance.getColorScheme());
  } catch {
    return 'light';
  }
}

/** The scheme this run of the app uses (fixed until restart). */
export const scheme: Scheme = bootScheme();
export const palette: Palette = scheme === 'dark' ? darkPalette : lightPalette;

/** The wallpaper behind a chat, as chosen in Settings (changes at once, no restart). */
export const useWallpaper = (): string => WALLPAPERS[useSettings().wallpaper][scheme];

export const colors = {
  ...palette,
  bg: palette.page,
  card: palette.surface,
  primary: palette.green,
  onPrimary: palette.white,
};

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

export const type = {
  clock: { fontFamily: font.extrabold, fontSize: 40, lineHeight: 44, letterSpacing: -0.8, color: colors.ink },
  h1: { fontFamily: font.heading, fontSize: 20, lineHeight: 26, color: colors.ink },
  h2: { fontFamily: font.heading, fontSize: 16, lineHeight: 22, color: colors.ink },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 21, color: colors.ink2 },
  bodyBold: { fontFamily: font.bold, fontSize: 15, lineHeight: 21, color: colors.ink },
  small: { fontFamily: font.regular, fontSize: 13, lineHeight: 18, color: colors.muted },
  label: { fontFamily: font.bold, fontSize: 13, lineHeight: 18, color: colors.ink },
  caption: { fontFamily: font.medium, fontSize: 11.5, lineHeight: 15, color: colors.muted },
} as const;
