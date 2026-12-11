/** The app's one settings store, on the phone's private files. */
import { useSyncExternalStore } from 'react';
import { fileStore } from '../punch/storage';
import { createSettingsStore } from './store';
import type { Settings } from './model';

export const settingsStore = createSettingsStore(fileStore);

export function useSettings(): Settings {
  return useSyncExternalStore(settingsStore.subscribe, settingsStore.get, settingsStore.get);
}

export * from './model';

/**
 * Changing the theme or text size redraws every screen from the start (the
 * root re-mounts on it). The Settings screen sets this so the app opens
 * Settings again right after.
 */
export const themeSwitch = { reopen: false };
