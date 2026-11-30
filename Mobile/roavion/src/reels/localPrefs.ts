/**
 * Follow for reels — UI ONLY, kept in memory on this phone for this app session.
 * The reels API has no follow endpoint yet, so nothing is sent to the server and
 * nothing here survives an app restart. (Save used to live here too; it is now
 * on the server — see useSaveReel in ./useReels.)
 */
import { useSyncExternalStore } from 'react';

const followed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => version;

/** Returns the new state. */
export function toggleFollow(creatorId: string): boolean {
  const on = !followed.has(creatorId);
  if (on) followed.add(creatorId);
  else followed.delete(creatorId);
  emit();
  return on;
}

export function useFollowing(creatorId: string | null): boolean {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return creatorId != null && followed.has(creatorId);
}

