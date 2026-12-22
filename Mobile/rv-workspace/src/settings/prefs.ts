/**
 * This phone's own app settings (look, sound, text size). Pure: no storage and
 * no React, so the rules are unit-tested on their own. Saved on the device only;
 * nothing here goes to the server (which alerts ring the phone is a server
 * setting — see app/notification-settings.tsx).
 */
export type ThemeChoice = 'light' | 'dark' | 'system';
export type TextSize = 'normal' | 'large';
export type Scheme = 'light' | 'dark';

export type Prefs = {
  /** Light by default: the owner likes the website look. */
  theme: ThemeChoice;
  /** Play the alert sound for a notification that arrives while the app is open. */
  sound: boolean;
  /** Vibrate for taps, saves and errors, and for alerts while the app is open. */
  vibrate: boolean;
  textSize: TextSize;
  /** App lock: fingerprint, face or phone PIN to open the app. Off until the person turns it on. */
  appLock: boolean;
};

export const DEFAULT_PREFS: Prefs = Object.freeze({ theme: 'light', sound: true, vibrate: true, textSize: 'normal', appLock: false }) as Prefs;

const THEMES: readonly ThemeChoice[] = ['light', 'dark', 'system'];
const SIZES: readonly TextSize[] = ['normal', 'large'];

/** Whatever was stored (missing, old, broken JSON) becomes a full, valid Prefs — never a throw. */
export function parsePrefs(raw: string | null | undefined): Prefs {
  if (!raw) return { ...DEFAULT_PREFS };
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return { ...DEFAULT_PREFS }; }
  if (!v || typeof v !== 'object') return { ...DEFAULT_PREFS };
  const o = v as Record<string, unknown>;
  return {
    theme: THEMES.includes(o.theme as ThemeChoice) ? (o.theme as ThemeChoice) : DEFAULT_PREFS.theme,
    sound: typeof o.sound === 'boolean' ? o.sound : DEFAULT_PREFS.sound,
    vibrate: typeof o.vibrate === 'boolean' ? o.vibrate : DEFAULT_PREFS.vibrate,
    textSize: SIZES.includes(o.textSize as TextSize) ? (o.textSize as TextSize) : DEFAULT_PREFS.textSize,
    appLock: typeof o.appLock === 'boolean' ? o.appLock : DEFAULT_PREFS.appLock,
  };
}

export function serializePrefs(p: Prefs): string {
  return JSON.stringify({ theme: p.theme, sound: p.sound, vibrate: p.vibrate, textSize: p.textSize, appLock: p.appLock });
}

/** Which colours to draw with. "Same as phone" follows the phone; an unknown phone setting means light. */
export function resolveScheme(theme: ThemeChoice, phone: string | null | undefined): Scheme {
  if (theme === 'system') return phone === 'dark' ? 'dark' : 'light';
  return theme;
}

/** Large text = every text style 15% bigger (and the line height with it). */
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.15 };

/**
 * Colours and text sizes are read once when the app starts (every screen's
 * styles are built then), so changing either restarts the app — the only way
 * no screen is left half in the old look.
 */
export function needsRestart(before: Prefs, after: Prefs, phone: string | null | undefined): boolean {
  return resolveScheme(before.theme, phone) !== resolveScheme(after.theme, phone) || before.textSize !== after.textSize;
}
