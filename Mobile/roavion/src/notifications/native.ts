/**
 * Lazy access to expo-notifications.
 *
 * Importing expo-notifications at the top of a file loads its native parts
 * (ExpoApplication among them) the moment the app opens. Expo Go does not
 * ship all of them, so a top-level import crashed the whole app on launch
 * ("Cannot find native module 'ExpoApplication'") before any of our own
 * "skip push in Expo Go" checks could run. Loading it here, only where push
 * is supported, keeps Expo Go and web working; dev/store builds are unchanged.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';

type NotificationsModule = typeof import('expo-notifications');

/** Expo Go cannot receive remote notifications; web has no Expo push. */
export const pushUnsupported = (): boolean =>
  Platform.OS === 'web' || Constants.executionEnvironment === 'storeClient';

let cached: NotificationsModule | null | undefined;

/** expo-notifications, or null where it is unsupported or fails to load. Never throws. */
export function loadNotifications(): NotificationsModule | null {
  if (cached !== undefined) return cached;
  if (pushUnsupported()) {
    cached = null;
    return cached;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('expo-notifications') as NotificationsModule;
  } catch {
    cached = null;
  }
  return cached;
}
