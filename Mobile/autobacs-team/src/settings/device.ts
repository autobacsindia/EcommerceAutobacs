/**
 * The phone-side actions on the Settings screen: open the phone's own
 * notification settings for this app, and clear the app's cache files.
 */
import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { Directory, Paths } from 'expo-file-system';

/** Android: straight to this app's notification page; iPhone: this app's settings. */
export async function openPhoneNotificationSettings(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      // Lazy: Expo Go may not ship expo-intent-launcher's native half.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const IntentLauncher = require('expo-intent-launcher') as typeof import('expo-intent-launcher');
      const pkg = Constants.expoConfig?.android?.package ?? 'in.autobacs.team';
      await IntentLauncher.startActivityAsync('android.settings.APP_NOTIFICATION_SETTINGS', {
        extra: { 'android.provider.extra.APP_PACKAGE': pkg },
      });
      return;
    } catch {
      // fall through to the app's settings page
    }
  }
  await Linking.openSettings().catch(() => {});
}

/**
 * Delete the app's cache folder (downloaded payslip PDFs, picked photos,
 * leftover camera frames). Never touches the punch queue, saved settings or
 * the alarm tone — those live in the documents folder. Returns bytes freed.
 */
export function clearCacheFiles(): number {
  if (Platform.OS === 'web') return 0;
  let freed = 0;
  const dir = new Directory(Paths.cache);
  if (!dir.exists) return 0;
  for (const item of dir.list()) {
    try {
      freed += item.size ?? 0;
      item.delete();
    } catch {
      // a file in use (an open PDF) stays; the rest still go
    }
  }
  return freed;
}

/** "2.4 MB" */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
