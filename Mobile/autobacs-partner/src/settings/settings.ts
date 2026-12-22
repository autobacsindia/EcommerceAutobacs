/**
 * The supplier's app settings (Settings screen): what they are, their defaults,
 * and how they are saved on this phone. Pure — no React Native imports — so
 * tests/settings.test.ts covers parsing, saving and loading.
 *
 * Saved as one small JSON string under STORAGE_KEY. Anything unreadable
 * (corrupt, an older or newer app's shape, a wrong type) falls back to the
 * default for THAT field only, so one bad value never resets the rest.
 */
import type { Scheme, TextSize } from '../theme';

export type Appearance = 'light' | 'dark' | 'system';

/** Update kinds a supplier can turn off (the server's MUTABLE_KINDS, supplierPortal/push.js). */
export const ALERT_KINDS = ['enquiry', 'listing', 'payment', 'stock', 'account'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export const ALERT_LABELS: Record<AlertKind, { title: string; hint: string }> = {
  enquiry: { title: 'Enquiries and quotes', hint: 'A shop asks for your price, or your Carkart quote is ready' },
  listing: { title: 'Product checks', hint: 'A product is live, needs a fix, or a price review' },
  payment: { title: 'Payments', hint: 'Money sent to your bank' },
  stock: { title: 'Low stock', hint: 'A product is running low or out' },
  account: { title: 'Account', hint: 'Your account review' },
};

export type Settings = {
  appearance: Appearance;
  textSize: TextSize;
  /** In-app sounds (alert chime while the app is open, "Test sound"). */
  sound: boolean;
  /** 0–100, for the app's own sounds only. */
  volume: number;
  /** Taps of feedback and the buzz with an in-app alert. */
  vibration: boolean;
  /** All pop-ups for this phone. Off = this phone is removed from the server's list. */
  notifications: boolean;
  /** Ask for the phone's fingerprint, face or PIN to open the app. */
  appLock: boolean;
  /** Accounts that both sell to us and buy from us: the half they last used. */
  side: 'stock' | 'buy';
  /** Per kind; false = this phone is not sent that kind. */
  alerts: Record<AlertKind, boolean>;
};

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  // Light stays the default: it matches the website.
  appearance: 'light',
  textSize: 'normal',
  sound: true,
  volume: 70,
  vibration: true,
  notifications: true,
  appLock: false,
  side: 'stock',
  alerts: Object.freeze({ enquiry: true, listing: true, payment: true, stock: true, account: true }),
}) as Settings;

export const STORAGE_KEY = 'partner.settings.v1';
export const VOLUME_STEP = 10;

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** 0–100 in VOLUME_STEP steps. */
export function clampVolume(v: unknown, fallback = DEFAULT_SETTINGS.volume): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v / VOLUME_STEP) * VOLUME_STEP));
}

/** Saved text → settings. Never throws. */
export function parseSettings(raw: string | null | undefined): Settings {
  let v: Record<string, unknown> = {};
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed as Record<string, unknown>;
    } catch {
      // Corrupt: defaults.
    }
  }
  const d = DEFAULT_SETTINGS;
  const a = v.alerts && typeof v.alerts === 'object' ? (v.alerts as Record<string, unknown>) : {};
  return {
    appearance: oneOf(v.appearance, ['light', 'dark', 'system'], d.appearance),
    textSize: oneOf(v.textSize, ['normal', 'large'], d.textSize),
    sound: bool(v.sound, d.sound),
    volume: clampVolume(v.volume),
    vibration: bool(v.vibration, d.vibration),
    notifications: bool(v.notifications, d.notifications),
    appLock: bool(v.appLock, d.appLock),
    side: oneOf(v.side, ['stock', 'buy'], d.side),
    alerts: Object.fromEntries(ALERT_KINDS.map((k) => [k, bool(a[k], d.alerts[k])])) as Settings['alerts'],
  };
}

export function serializeSettings(s: Settings): string {
  return JSON.stringify(parseSettings(JSON.stringify(s)));
}

/** A change from the Settings screen; `alerts` may be partial. */
export type SettingsPatch = Partial<Omit<Settings, 'alerts'>> & { alerts?: Partial<Settings['alerts']> };

export function mergeSettings(s: Settings, patch: SettingsPatch): Settings {
  return parseSettings(JSON.stringify({ ...s, ...patch, alerts: { ...s.alerts, ...(patch.alerts ?? {}) } }));
}

/** The scheme to render: the supplier's choice, or the phone's when "Same as phone". */
export function resolveScheme(appearance: Appearance, phone: string | null | undefined): Scheme {
  if (appearance === 'system') return phone === 'dark' ? 'dark' : 'light';
  return appearance;
}

/**
 * Screens where re-mounting for a new look loses nothing: lists, read-only
 * pages, Settings. Anywhere else (a form, a scan session, a product page with
 * its stock form) a look change the PHONE makes (automatic dark mode at
 * sunset) waits until the supplier leaves, so half-typed work is never lost.
 */
const LOOK_SAFE = new Set(['/', '/home', '/products', '/enquiries', '/payments', '/updates', '/profile', '/settings', '/help', '/welcome', '/stock-report', '/sales', '/statement', '/stock-takes', '/reorder', '/expenses', '/shop', '/orders']);
export function isLookSafeRoute(path: string | null | undefined): boolean {
  if (!path) return true;
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return LOOK_SAFE.has(p);
}

/** The phone scheme to render with: the phone's latest, unless held on a form. */
export function nextPhoneScheme<T>(applied: T, phone: T, hold: boolean): T {
  return hold ? applied : phone;
}

/** Kinds this phone turned off, for PUT /partner/me/push-token. */
export function mutedKinds(s: Settings): AlertKind[] {
  return ALERT_KINDS.filter((k) => !s.alerts[k]);
}

/** May an alert of this push kind make a sound / buzz in the app? (`many` = a summary of several.) */
export function alertAllowed(s: Settings, kind: unknown): boolean {
  if (!s.notifications) return false;
  if (typeof kind === 'string' && (ALERT_KINDS as readonly string[]).includes(kind)) return s.alerts[kind as AlertKind];
  return true;
}

/** Where settings are kept. Synchronous so the look is known before the first frame. */
export type SettingsStorage = { get(key: string): string | null; set(key: string, value: string): void };

export function loadSettings(storage: SettingsStorage): Settings {
  try {
    return parseSettings(storage.get(STORAGE_KEY));
  } catch {
    return parseSettings(null);
  }
}

/** Returns false when the phone refused to save (the choice still applies until the app closes). */
export function saveSettings(storage: SettingsStorage, s: Settings): boolean {
  try {
    storage.set(STORAGE_KEY, serializeSettings(s));
    return true;
  } catch {
    return false;
  }
}
