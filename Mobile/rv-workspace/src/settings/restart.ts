/**
 * Restart the app so a new look or text size applies to every screen at once.
 * A release build reloads through expo-updates (keeps the current update); a
 * dev build through DevSettings; the web preview reloads the page.
 */
import { DevSettings, Platform } from 'react-native';
import * as Updates from 'expo-updates';

export async function restartApp(): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.location?.reload();
    return;
  }
  try {
    await Updates.reloadAsync();
  } catch {
    DevSettings.reload();
  }
}
