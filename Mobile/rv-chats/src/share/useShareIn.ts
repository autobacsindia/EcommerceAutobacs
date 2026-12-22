/**
 * Opens "Send to…" (app/share.tsx) when another app shares something here.
 *
 * The shared item waits in the phone's side of expo-sharing until it is taken,
 * so it survives signing in and unlocking: the screen opens only once someone
 * is signed in and the app lock is off. Looked for when the app starts, each
 * time it comes to the front, and when a share arrives while it is in front
 * (split screen). Android only: the iPhone share menu needs a separate extension.
 */
import { useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { router } from 'expo-router';
import { hasNativeModule } from '../lib/nativeModule';
import { isAppLocked, useAppLocked } from '../settings/AppLock';
import type { LocalFile } from '../api/types';
import { isSharePath, isWords, sharedFile, sharedText } from './shared';

type Sharing = typeof import('expo-sharing');
function sharing(): Sharing | null {
  if (Platform.OS !== 'android' || !hasNativeModule('ExpoSharing')) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-sharing') as Sharing;
}

/** Is something waiting to be sent somewhere? */
export function hasShare(): boolean {
  try {
    return (sharing()?.getSharedPayloads().length ?? 0) > 0;
  } catch {
    return false; // an older build
  }
}

/** Done with it (put in a chat, or cancelled). Also deletes the phone's temporary copies. */
export function clearShare(): void {
  try {
    sharing()?.clearSharedPayloads();
  } catch {
    // nothing to clear
  }
}

/** Reads it: words at once, files copied by the phone into the app's cache first. */
export async function readShare(): Promise<{ text: string; files: LocalFile[]; lost: number }> {
  const S = sharing();
  const list = S?.getSharedPayloads() ?? [];
  // Never "resolve" words: for a link that would fetch the page, and fail with no signal.
  if (!S || list.every(isWords)) return { text: sharedText(list), files: [], lost: 0 };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const files: LocalFile[] = [];
  for (const p of await S.getResolvedSharedPayloadsAsync()) {
    const f = sharedFile(p);
    if (!f) continue;
    const onDisk = new File(f.uri);
    // The real size: what the other app says may be missing or wrong. No file = it could not be copied.
    if (onDisk.exists) files.push({ ...f, size: onDisk.size ?? f.size });
  }
  return { text: sharedText(list), files, lost: list.length - files.length };
}

let open = false;
/** app/share.tsx says when it is on screen, so coming back to it does not open a second one. */
export const setShareOpen = (v: boolean): void => {
  open = v;
};

/** Calls back when something is shared while the app is open. */
export function onShare(cb: () => void): () => void {
  if (Platform.OS !== 'android') return () => undefined;
  const link = Linking.addEventListener('url', ({ url }) => {
    if (isSharePath(url)) cb();
  });
  return () => link.remove();
}

export function useShareIn(signedIn: boolean): void {
  const locked = useAppLocked();
  const [look, setLook] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const again = () => setLook((n) => n + 1);
    const front = AppState.addEventListener('change', (s) => {
      if (s === 'active') again();
    });
    const off = onShare(again);
    return () => {
      front.remove();
      off();
    };
  }, []);
  useEffect(() => {
    // isAppLocked too: on a cold start the lock goes up in the same pass, after `locked` was read.
    if (!signedIn || locked || isAppLocked() || open || !hasShare()) return;
    open = true;
    router.push('/share');
  }, [look, signedIn, locked]);
}
