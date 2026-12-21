/**
 * The Settings screen's choices, kept on this phone (not per account, not on
 * the server): colours, in-app sounds, vibration, chat text size, Enter-to-send.
 *
 * READ SYNCHRONOUSLY AT START-UP. The colours are fixed when the app starts
 * (theme.ts reads `bootSettings()` before any screen's styles are made), so the
 * stored value must be readable without awaiting. expo-secure-store has a
 * synchronous getItem; the value is a few hundred bytes. The web preview uses
 * localStorage. A broken or missing store gives the defaults — never a crash.
 *
 * Defaults keep the app exactly as it was: light colours (the owner prefers
 * the website look), sounds and vibration on, normal text, Enter = new line.
 */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type TextSize = 'normal' | 'large';
export const WALLPAPER_CHOICES = ['classic', 'mint', 'sky', 'sand', 'rose', 'plain'] as const;
export type Wallpaper = (typeof WALLPAPER_CHOICES)[number];

export type Settings = {
  theme: ThemeChoice;
  /** In-app sounds: the "sent" pop and the new-message ding while RV Chats is open. */
  sounds: boolean;
  /** 0.2 … 1, in steps of 0.2. Only the app's own sounds; the phone's volume is the phone's. */
  volume: number;
  /** Taps of vibration on long-press, reactions, and a new message while the app is open. */
  vibration: boolean;
  textSize: TextSize;
  /** The colour behind the bubbles in every chat. */
  wallpaper: Wallpaper;
  /** On: the keyboard's Enter key sends. Off (default): Enter starts a new line, the arrow sends. */
  enterToSend: boolean;
  /** App lock: fingerprint / face / phone PIN to open RV Chats (WhatsApp's "Fingerprint lock"). */
  appLock: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  sounds: true,
  volume: 0.8,
  vibration: true,
  textSize: 'normal',
  wallpaper: 'classic',
  enterToSend: false,
  appLock: false,
};

/** Message text in chats (bubbles and the typing box). Large ≈ WhatsApp's "Large". */
export const CHAT_TEXT: Record<TextSize, { fontSize: number; lineHeight: number }> = {
  normal: { fontSize: 15.5, lineHeight: 21 },
  large: { fontSize: 18.5, lineHeight: 25 },
};
export const COMPOSER_TEXT: Record<TextSize, { fontSize: number; lineHeight: number }> = {
  normal: { fontSize: 16, lineHeight: 22 },
  large: { fontSize: 19, lineHeight: 26 },
};

export const VOLUME_STEPS = [0.2, 0.4, 0.6, 0.8, 1] as const;

/** Snaps any number onto the nearest volume step. */
export function snapVolume(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_SETTINGS.volume;
  return VOLUME_STEPS.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), VOLUME_STEPS[0]);
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** Whatever is on disk (old, partial, hand-edited, garbage) → a complete, valid Settings. */
export function parseSettings(json: string | null | undefined): Settings {
  let raw: Record<string, unknown> = {};
  try {
    const v: unknown = json ? JSON.parse(json) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>;
  } catch {
    // fall through to the defaults
  }
  const d = DEFAULT_SETTINGS;
  return {
    theme: pick(raw.theme, ['light', 'dark', 'system'] as const, d.theme),
    sounds: bool(raw.sounds, d.sounds),
    volume: 'volume' in raw ? snapVolume(raw.volume) : d.volume,
    vibration: bool(raw.vibration, d.vibration),
    textSize: pick(raw.textSize, ['normal', 'large'] as const, d.textSize),
    wallpaper: pick(raw.wallpaper, WALLPAPER_CHOICES, d.wallpaper),
    enterToSend: bool(raw.enterToSend, d.enterToSend),
    appLock: bool(raw.appLock, d.appLock),
  };
}

export type SettingsBackend = {
  /** Must be synchronous: it runs before the first screen is styled. */
  readSync: () => string | null;
  write: (json: string) => Promise<void>;
};

const KEY = 'rv-chats.settings';

function defaultBackend(): SettingsBackend {
  if (Platform.OS === 'web') {
    return {
      readSync: () => globalThis.localStorage?.getItem(KEY) ?? null,
      write: async (json) => globalThis.localStorage?.setItem(KEY, json),
    };
  }
  // Lazy, so the pure helpers above stay importable in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
  return {
    readSync: () => SecureStore.getItem(KEY),
    write: (json) => SecureStore.setItemAsync(KEY, json),
  };
}

let backend: SettingsBackend | null = null;
let state: Settings | null = null;
let boot: Settings | null = null;
const listeners = new Set<() => void>();

function load(): Settings {
  if (state) return state;
  backend = backend ?? defaultBackend();
  let json: string | null = null;
  try {
    json = backend.readSync();
  } catch {
    json = null;
  }
  state = parseSettings(json);
  return state;
}

/** Current settings (loaded once, synchronously). */
export function getSettings(): Settings {
  return load();
}

/**
 * The settings as they were when the app started. Colours follow THIS, not the
 * live value: a change of theme takes effect on restart (see settings screen).
 */
export function bootSettings(): Settings {
  boot = boot ?? load();
  return boot;
}

/** Saves a change. The screen updates at once; a failed write keeps it for this session only. */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = parseSettings(JSON.stringify({ ...load(), ...patch }));
  state = next;
  listeners.forEach((l) => l());
  try {
    await backend!.write(JSON.stringify(next));
  } catch {
    // Not saved to disk: it still applies until the app closes.
  }
  return next;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, load, load);
}

/** Tests only: a fake disk, and a fresh start. */
export function __resetSettingsForTests(b: SettingsBackend | null): void {
  backend = b;
  state = null;
  boot = null;
  listeners.clear();
}
