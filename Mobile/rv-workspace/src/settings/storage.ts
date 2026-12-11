/**
 * Where Prefs live on the phone. The read is SYNCHRONOUS on purpose: the theme
 * is chosen while src/theme.ts loads, before the first screen is drawn, so the
 * app never flashes light then dark. Storage failing just means the defaults.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { parsePrefs, serializePrefs, type Prefs } from './prefs';

// SecureStore keys allow only [A-Za-z0-9._-]. One per phone, not per person: it is the phone's look.
export const PREFS_KEY = 'rv-workspace.settings';

export function readPrefsSync(): Prefs {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(PREFS_KEY) ?? null : SecureStore.getItem(PREFS_KEY);
    return parsePrefs(raw);
  } catch {
    return parsePrefs(null);
  }
}

export async function writePrefs(p: Prefs): Promise<void> {
  const raw = serializePrefs(p);
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(PREFS_KEY, raw);
  else await SecureStore.setItemAsync(PREFS_KEY, raw);
}
