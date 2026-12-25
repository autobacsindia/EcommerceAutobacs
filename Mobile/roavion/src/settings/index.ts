/**
 * App settings, saved on this phone (they survive restarts, not reinstalls,
 * and are not synced to the account).
 *
 *   const settings = useSettings();          // re-renders on change
 *   updateSettings({ vibration: false });
 *   getSettings().reelsSound                  // outside React
 *
 * `BOOT` is what this run started with. Colours and text size come from it
 * (src/theme.ts), so changing them shows after the app is reopened.
 */
import { useSyncExternalStore } from 'react';
import { Appearance, Dimensions, PixelRatio, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createSettingsStore, memoryStorage, type SyncStorage } from './core';
import { osTextFactor, screenTextScale } from './textFit';
import { resolveScheme, TEXT_SCALE, type Scheme, type Settings, type TextSize } from './rules';

export * from './rules';

function phoneStorage(): SyncStorage {
  if (Platform.OS === 'web') {
    try {
      const ls = globalThis.localStorage;
      if (ls) return { get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v) };
    } catch {
      /* private mode: fall through to memory */
    }
    return memoryStorage();
  }
  // Synchronous on purpose (see src/theme.ts). A few hundred bytes, read once.
  return { get: (k) => SecureStore.getItem(k), set: (k, v) => SecureStore.setItem(k, v) };
}

const store = createSettingsStore(phoneStorage());

/** The phone's own light/dark setting right now (null when unknown). */
export const phoneScheme = (): string | null => {
  try {
    return Appearance.getColorScheme() ?? null;
  } catch {
    return null;
  }
};

/** What this run of the app started with. */
export const BOOT: Readonly<{ scheme: Scheme; textSize: TextSize; textScale: number; screenScale: number; osFactor: number }> = (() => {
  const s = store.get();
  // The window on web (a browser tab), the whole screen on a phone.
  const screen = Dimensions.get(Platform.OS === 'web' ? 'window' : 'screen');
  return Object.freeze({
    scheme: resolveScheme(s.appearance, phoneScheme()),
    textSize: s.textSize,
    textScale: TEXT_SCALE[s.textSize],
    screenScale: screenTextScale(Math.min(screen.width, screen.height)),
    osFactor: osTextFactor(PixelRatio.getFontScale()),
  });
})();

export const getSettings = (): Settings => store.get();
export const updateSettings = (patch: Partial<Settings>): Settings => store.update(patch);
export const settingsSaveFailed = (): boolean => store.lastSaveFailed();
export const subscribeSettings = store.subscribe;

export function useSettings(): Settings {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
