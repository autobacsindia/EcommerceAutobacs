/**
 * Which native modules this binary actually ships.
 *
 * Expo Go (the store app the owner tests with) carries a fixed set of native
 * modules, and the set differs from our own build. A package whose native half
 * is missing throws "Cannot find native module 'X'" the moment it is IMPORTED,
 * which takes down the whole route tree. So the few packages that may be
 * missing are loaded lazily, behind `hasNativeModule`, and the app degrades
 * (no push, no PDF intent) instead of crashing at start-up.
 */
import { requireOptionalNativeModule } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';

/** True when running inside the Expo Go store app (not our own build). */
export const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

const seen = new Map<string, boolean>();

export function hasNativeModule(name: string): boolean {
  const hit = seen.get(name);
  if (hit !== undefined) return hit;
  let ok = false;
  try {
    ok = requireOptionalNativeModule(name) != null;
  } catch {
    ok = false;
  }
  seen.set(name, ok);
  return ok;
}

/** Native modules the app's packages need; dev-only report of the missing ones. */
const USED = [
  'ExpoApplication',
  'ExpoCrypto',
  'ExpoDevice',
  'ExpoSecureStore',
  'ExpoLocation',
  'ExpoCamera',
  'ExpoHaptics',
  'ExpoImageManipulator',
  'FileSystem',
  'ExpoSharing',
  'ExpoIntentLauncher',
  'ExpoLocalAuthentication',
] as const;

export function reportMissingNativeModules(): void {
  if (!__DEV__) return;
  const missing = USED.filter((m) => !hasNativeModule(m));
  if (missing.length) console.warn(`[native] not in this binary: ${missing.join(', ')}${IS_EXPO_GO ? ' (Expo Go)' : ''}`);
}
