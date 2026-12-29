/**
 * Autobacs design tokens — design "Premium launch" (owner approved 2026-11-22).
 *
 * THE RULE: every colour comes from the Autobacs logo or the website's
 * store.css. No other hue may appear in the app. Translucent versions of these
 * colours (scrims, glass, soft fills) are made with `alpha()` below, so they
 * stay the same hue. A screen that hard-codes a hex is a screen that drifts the
 * next time the brand is touched — import from here instead.
 *
 * The cheat-sheet for screen authors lives in the session notes
 * (`mobile-premium-foundation.md`); this file is the source of truth.
 */

import { BOOT } from './settings';
import { fitText } from './settings/textFit';
import { buildColors, buildSlideTones, palette } from './themeColors';

export { alpha, forest, mix, palette, type ColorTokens, type SlideTone } from './themeColors';

/** Light or dark, fixed for this run of the app (Settings → Appearance; see src/settings). */
export const scheme = BOOT.scheme;
export const isDark = scheme === 'dark';

/**
 * Semantic colours for this run. Screens import `colors` and build their
 * StyleSheets once, so a theme change shows after the app is reopened.
 * Values: src/themeColors.ts.
 */
export const colors = buildColors(scheme);

/** Website hero slide tones, for this run's scheme. */
export const slideTones = buildSlideTones(scheme);

/**
 * Every literal font size / line height goes through this: `fontSize: fs(15)`.
 * It fits text to the phone's width, applies Settings → Text size, and limits
 * how far the phone's own font setting can grow it (src/settings/textFit.ts).
 * A size that skips `fs` is a size that breaks the layout on somebody's phone.
 */
export const fs = (n: number): number => fitText(n, { screen: BOOT.screenScale, choice: BOOT.textScale, os: BOOT.osFactor });

/** For text already sized from its box (the home banner): only the phone-setting limit. */
export const fsBox = (n: number): number => Math.round(n * BOOT.osFactor * 2) / 2;

/** The logo's three slanted stripes, in order. */
export const stripes = [palette.green, palette.white, palette.steel] as const;

// ── shape & spacing ─────────────────────────────────────────────────────────

export const radius = {
  /** Badges, small tags. */
  sm: 8,
  /** Inputs, small cards, tiles. */
  md: 12,
  /** Cards, sheets' inner panels. */
  lg: 16,
  /** Hero cards, bottom sheets. */
  xl: 22,
  pill: 999,
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

/** Minimum touch target (Apple HIG 44, Material 48 — we use 44 + hitSlop). */
export const touch = { min: 44 } as const;

// ── type ─────────────────────────────────────────────────────────────────────

/**
 * Two faces, exactly as the website: Montserrat for display/headings, DM Sans
 * for body and UI. Weight is chosen by FAMILY, not fontWeight: Android ignores
 * fontWeight on custom fonts.
 */
export const font = {
  regular: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  bold: 'DMSans_700Bold',
  semibold: 'Montserrat_600SemiBold',
  heading: 'Montserrat_700Bold',
  extrabold: 'Montserrat_800ExtraBold',
} as const;

/**
 * Type scale. New: `display`, `caption`, `overline`. Kept for existing screens:
 * `h3`, `small`, `tiny`, `price`.
 */
export const type = {
  /** Hero titles, launch, big empty-state titles. Montserrat 800 28/34. */
  display: { fontFamily: font.extrabold, fontSize: fs(28), lineHeight: fs(34), letterSpacing: -0.4, color: colors.ink },
  h1: { fontFamily: font.heading, fontSize: fs(22), lineHeight: fs(28), letterSpacing: -0.22, color: colors.ink },
  h2: { fontFamily: font.heading, fontSize: fs(18), lineHeight: fs(24), letterSpacing: -0.15, color: colors.ink },
  h3: { fontFamily: font.semibold, fontSize: fs(16), lineHeight: fs(22), color: colors.ink },
  body: { fontFamily: font.regular, fontSize: fs(15), lineHeight: fs(22), color: colors.ink2 },
  small: { fontFamily: font.regular, fontSize: fs(13), lineHeight: fs(18), color: colors.muted },
  caption: { fontFamily: font.medium, fontSize: fs(12), lineHeight: fs(16), color: colors.muted },
  tiny: { fontFamily: font.medium, fontSize: fs(11), lineHeight: fs(15), color: colors.muted },
  /** Letter-spaced caps above a title ("NEW ARRIVALS"). Pass UPPERCASE text or use <Overline>. */
  overline: {
    fontFamily: font.bold,
    fontSize: fs(11),
    lineHeight: fs(14),
    letterSpacing: 1.6,
    textTransform: 'uppercase' as const,
    color: colors.green,
  },
  price: { fontFamily: font.bold, fontSize: fs(18), color: colors.ink },
} as const;

// ── elevation ───────────────────────────────────────────────────────────────

/**
 * Paired iOS shadow + Android elevation, so a card lifts the same amount on
 * both. Spread into a style: `{ ...elevation.e1 }`.
 */
export const elevation = {
  e0: { shadowColor: palette.ink, shadowOpacity: 0, shadowRadius: 0, shadowOffset: { width: 0, height: 0 }, elevation: 0 },
  /** Resting card. */
  e1: { shadowColor: palette.ink, shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  /** White content card on the light page: soft and wide, never a hard line. */
  card: { shadowColor: palette.ink, shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 2 },
  /** Floating chip, sticky bar. */
  e2: { shadowColor: palette.ink, shadowOpacity: 0.1, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
  /** Tab bar, sheet, toast. */
  e3: { shadowColor: palette.ink, shadowOpacity: 0.18, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 10 },
  /** Green glow under the Reels button. */
  glow: { shadowColor: palette.green, shadowOpacity: 0.45, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
} as const;

/** Older names — same values as e1 / e2. */
export const shadow = { card: elevation.e1, raised: elevation.e2 } as const;

/** Standard white card: radius lg, hairline border. Pair with elevation.e1. */
export const cardSurface = {
  backgroundColor: colors.card,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.line,
} as const;

// ── motion ───────────────────────────────────────────────────────────────────

export const motion = {
  duration: { fast: 150, base: 250, slow: 400 },
  /** Reanimated `withSpring` config for presses and sheets. */
  spring: { damping: 18, stiffness: 240, mass: 1 },
  /** Softer spring for sheets/toasts entering. */
  springGentle: { damping: 22, stiffness: 180, mass: 1 },
  /** Scale a tappable shrinks to while pressed. */
  pressScale: 0.97,
  /** Launch intro hard cap (ms). */
  introMax: 1600,
} as const;

// ── formatting ───────────────────────────────────────────────────────────────

/** Indian rupee formatting, matching the website (₹1,68,550 — no decimals). */
export function inr(amount: number | null | undefined): string {
  const n = Number(amount ?? 0);
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}
