/**
 * Settings in React: read once, synchronously, when this module loads (so the
 * first frame already has the right look — no white flash before dark), saved
 * on this phone on every change, and applied:
 *   look (appearance, text size) → theme.applyLook + `lookKey` (the root
 *                                  re-mounts the screens with it)
 *   vibration                    → haptics on/off
 *   notifications / alert kinds  → registerForPush (server list + muted kinds)
 *   sound / volume               → read when an alert arrives (push.ts)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Appearance, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { applyLook, currentLook } from '../theme';
import { setHapticsEnabled } from '../ui/haptics';
import { loadSettings, mergeSettings, nextPhoneScheme, resolveScheme, saveSettings, type Settings, type SettingsPatch, type SettingsStorage } from './settings';

/** SecureStore is native-only; Expo web (previews) uses localStorage. */
const storage: SettingsStorage =
  Platform.OS === 'web'
    ? { get: (k) => globalThis.localStorage?.getItem(k) ?? null, set: (k, v) => globalThis.localStorage?.setItem(k, v) }
    : { get: (k) => SecureStore.getItem(k), set: (k, v) => SecureStore.setItem(k, v) };

let current: Settings = loadSettings(storage);
applyLook({ scheme: resolveScheme(current.appearance, Appearance.getColorScheme()), textSize: current.textSize });
setHapticsEnabled(current.vibration);

/**
 * A new look re-mounts the screens, which drops the screen history. The screen
 * that changed it (Settings) asks to be shown again afterwards; the root does it.
 */
let returnTo: string | null = null;
export function returnAfterLookChange(path: string): void {
  returnTo = path;
}
export function takeReturnPath(): string | null {
  const p = returnTo;
  returnTo = null;
  return p;
}

/** For code outside React (the notification handler). */
export function getSettings(): Settings {
  return current;
}

type Ctx = {
  settings: Settings;
  update: (patch: SettingsPatch) => void;
  /** Changes whenever the look changes; the root uses it as a key. */
  lookKey: string;
  /** The root sets this while a form is open: phone-made look changes then wait. */
  setLookHold: (hold: boolean) => void;
  /** False when the phone refused to save the last change. */
  saved: boolean;
};

const SettingsContext = createContext<Ctx | null>(null);

const keyOf = () => `${currentLook().scheme}:${currentLook().textSize}`;

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(current);
  const [saved, setSaved] = useState(true);
  const [phone, setPhone] = useState(Appearance.getColorScheme());

  useEffect(() => {
    const sub = Appearance.addChangeListener(({ colorScheme }) => setPhone(colorScheme));
    return () => sub.remove();
  }, []);

  // A phone-made change (automatic dark mode) is held while a form is open, so
  // the re-mount never throws away typing; it applies once the supplier leaves.
  const [hold, setLookHold] = useState(false);
  const [appliedPhone, setAppliedPhone] = useState(phone);
  const nextPhone = nextPhoneScheme(appliedPhone, phone, hold);
  if (nextPhone !== appliedPhone) setAppliedPhone(nextPhone); // derived state: React re-renders at once

  // One place turns settings + phone scheme into the active look. Done while
  // rendering (idempotent) so the children below render with it in this pass.
  applyLook({ scheme: resolveScheme(settings.appearance, nextPhone), textSize: settings.textSize });
  const lookKey = keyOf();

  const update = useCallback((patch: SettingsPatch) => {
    const next = mergeSettings(current, patch);
    current = next;
    setHapticsEnabled(next.vibration);
    setSaved(saveSettings(storage, next));
    setSettings(next);
  }, []);

  const value = useMemo(() => ({ settings, update, lookKey, saved, setLookHold }), [settings, update, lookKey, saved]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings outside SettingsProvider');
  return ctx;
}

/** Runs `effect` when the push-related settings change (not on the first render). */
export function usePushSettingsChange(effect: (s: Settings) => void): void {
  const { settings } = useSettings();
  const first = useRef(true);
  const sig = `${settings.notifications}:${JSON.stringify(settings.alerts)}`;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    effect(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
}
