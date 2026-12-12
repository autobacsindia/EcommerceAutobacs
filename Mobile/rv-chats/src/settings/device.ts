/**
 * Phone-side actions behind the Settings screen: free the app's cache, and
 * restart the app (a new colour scheme applies on start — see theme.ts).
 */
import { DevSettings, Platform } from 'react-native';

/** Deletes the app's cache folder (opened files, photos picked to send, voice clips). Returns bytes freed. */
export async function clearFileCache(): Promise<number> {
  if (Platform.OS === 'web') return 0;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Directory, File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  let freed = 0;
  const walk = (dir: InstanceType<typeof Directory>) => {
    for (const item of dir.list()) {
      try {
        if (item instanceof File) {
          freed += item.size ?? 0;
          item.delete();
        } else {
          walk(item);
          item.delete();
        }
      } catch {
        // a file in use stays; the rest still go
      }
    }
  };
  try {
    walk(new Directory(Paths.cache));
  } catch {
    // nothing to clear
  }
  return freed;
}

export function prettyBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Restarts the app's screens (the same as closing and opening it). */
export async function restartApp(): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Updates = require('expo-updates') as typeof import('expo-updates');
    if (!__DEV__) {
      await Updates.reloadAsync();
      return;
    }
  } catch {
    // fall back below
  }
  DevSettings.reload();
}
