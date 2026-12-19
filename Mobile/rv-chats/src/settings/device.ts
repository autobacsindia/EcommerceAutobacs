/**
 * Phone-side actions behind the Settings screen: free the app's cache, and
 * restart the app (a new colour scheme applies on start — see theme.ts).
 */
import { DevSettings, Platform } from 'react-native';

/** Same file? (file:// vs a bare path, and URL-encoding, differ between pickers.) */
export function sameFile(a: string, b: string): boolean {
  const norm = (u: string) => {
    let s = u.replace(/^file:\/\//, '');
    try {
      s = decodeURI(s);
    } catch {
      /* keep as is */
    }
    return s.replace(/\/+$/, '');
  };
  return norm(a) === norm(b);
}

/**
 * Deletes the app's cache folder (opened files, voice clips, old photos) —
 * except `keep`: photos and files still waiting in a draft or an unsent
 * message, which would otherwise vanish and fail to send. Returns bytes freed.
 */
export async function clearFileCache(keep: string[] = []): Promise<number> {
  if (Platform.OS === 'web') return 0;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Directory, File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  let freed = 0;
  const walk = (dir: InstanceType<typeof Directory>) => {
    for (const item of dir.list()) {
      try {
        if (item instanceof File) {
          if (keep.some((k) => sameFile(k, item.uri))) continue;
          freed += item.size ?? 0;
          item.delete();
        } else {
          walk(item);
          // A folder that still holds a kept file stays.
          if (item.list().length === 0) item.delete();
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
