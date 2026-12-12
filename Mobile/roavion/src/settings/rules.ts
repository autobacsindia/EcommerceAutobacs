/**
 * App settings: the shape, the defaults, and the pure rules around them.
 *
 * Settings live on this phone only (see ./store). Nothing here touches React,
 * React Native or storage, so `npm test` checks every rule directly.
 */

export type AppearanceChoice = 'light' | 'dark' | 'system';
export type Scheme = 'light' | 'dark';
export type TextSize = 'normal' | 'large';
export type ReelsSound = 'muted' | 'sound';

export interface Settings {
  /** Light (default, matches the website), Dark, or follow the phone. */
  appearance: AppearanceChoice;
  textSize: TextSize;
  /** The app's own sounds (today: the 3D garage engine). Off = silent. */
  sounds: boolean;
  /** 0–1 in steps of 0.1, for the app's own sounds. Not the phone's volume. */
  volume: number;
  /** How a reel starts playing. */
  reelsSound: ReelsSound;
  /** Taps, success and error buzzes. */
  vibration: boolean;
  /** Reels start by themselves only on Wi-Fi; on mobile data, tap to play. */
  reelsWifiOnly: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  appearance: 'light',
  textSize: 'normal',
  sounds: true,
  volume: 0.7,
  reelsSound: 'sound',
  vibration: true,
  reelsWifiOnly: false,
});

/** Storage key; bump the suffix only with a migration in parseSettings. */
export const SETTINGS_KEY = 'roavion.settings.v1';

/** How much bigger "Large" text is. Kept modest so fixed-height pills don't clip. */
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.15 };

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** Clamp to 0–1 and round to the slider's 0.1 steps. Anything not a number → default. */
export function clampVolume(v: unknown, fallback = DEFAULT_SETTINGS.volume): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 10) / 10;
}

/**
 * Whatever was stored → a complete, valid Settings. Never throws: a corrupt or
 * missing value, an unknown option or a field from a future version falls back
 * field by field, so one bad value never resets everything else.
 */
export function normalizeSettings(input: unknown): Settings {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const d = DEFAULT_SETTINGS;
  return {
    appearance: oneOf(o.appearance, ['light', 'dark', 'system'] as const, d.appearance),
    textSize: oneOf(o.textSize, ['normal', 'large'] as const, d.textSize),
    sounds: bool(o.sounds, d.sounds),
    volume: clampVolume(o.volume),
    reelsSound: oneOf(o.reelsSound, ['muted', 'sound'] as const, d.reelsSound),
    vibration: bool(o.vibration, d.vibration),
    reelsWifiOnly: bool(o.reelsWifiOnly, d.reelsWifiOnly),
  };
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function serializeSettings(s: Settings): string {
  return JSON.stringify(normalizeSettings(s));
}

/** The colours to use: the choice, or the phone's when "Same as phone". Unknown phone → light. */
export function resolveScheme(choice: AppearanceChoice, phone: string | null | undefined): Scheme {
  if (choice === 'system') return phone === 'dark' ? 'dark' : 'light';
  return choice;
}

/**
 * Colours and text size are fixed when the app starts (every screen's styles are
 * built once), so a change shows after the app is reopened. True when what the
 * user picked differs from what this run was started with.
 */
export function needsRestart(
  started: { scheme: Scheme; textSize: TextSize },
  now: Settings,
  phone: string | null | undefined,
): boolean {
  return resolveScheme(now.appearance, phone) !== started.scheme || now.textSize !== started.textSize;
}

/** Volume for the app's own sounds: 0 when sounds are off. */
export function effectiveVolume(s: Pick<Settings, 'sounds' | 'volume'>): number {
  return s.sounds ? clampVolume(s.volume) : 0;
}

/**
 * Should a reel start by itself? With "Wi-Fi only", only on Wi-Fi or a wired
 * connection. An unknown connection type counts as mobile data: the safe
 * side for the customer's data plan is "tap to play".
 */
export function shouldAutoplay(wifiOnly: boolean, connection: string | null | undefined): boolean {
  if (!wifiOnly) return true;
  return connection === 'WIFI' || connection === 'ETHERNET';
}
