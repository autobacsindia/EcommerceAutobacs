/**
 * The live settings, shared by every screen: read from the phone once at start,
 * changed through setPrefs (saved, then everyone listening re-renders). Plain
 * module state + useSyncExternalStore — no provider to forget to mount.
 */
import { useSyncExternalStore } from 'react';
import type { Prefs } from './prefs';
import { readPrefsSync, writePrefs } from './storage';

let current: Prefs = readPrefsSync();
/** What the app STARTED with — colours and text size are fixed for this run (see needsRestart). */
export const startupPrefs: Prefs = current;
const listeners = new Set<() => void>();

export function getPrefs(): Prefs {
  return current;
}

/** Saves first; on a storage failure nothing changes and the error goes to the caller. */
export async function setPrefs(patch: Partial<Prefs>): Promise<Prefs> {
  const next = { ...current, ...patch };
  await writePrefs(next);
  current = next;
  listeners.forEach((l) => l());
  return next;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, getPrefs, getPrefs);
}
