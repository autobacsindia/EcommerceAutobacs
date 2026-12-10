import { useSyncExternalStore } from 'react';

/**
 * Is Rexa (the AI chat) on? One tiny shared store, so the help slot and the phone
 * Chat button in ContactFab agree without a second request.
 *
 *   unknown  not asked yet (first page, before idle) — nothing floating renders
 *   on       Rexa's widget
 *   off      the FAQ help bot, as before
 *
 * The answer is remembered for the tab (sessionStorage), so later pages render the
 * right launcher at once instead of swapping one in.
 */
export type RexaAvailability = 'unknown' | 'on' | 'off';

const STORAGE_KEY = 'rexa:available';
let state: RexaAvailability = 'unknown';
let read = false;
const listeners = new Set<() => void>();

function fromStorage(): RexaAvailability {
  if (read) return state;
  read = true;
  try {
    const v = window.sessionStorage.getItem(STORAGE_KEY);
    if (v === 'on' || v === 'off') state = v;
  } catch {
    /* private mode: ask the server */
  }
  return state;
}

export function setRexaAvailability(next: 'on' | 'off'): void {
  read = true;
  if (state === next) return;
  state = next;
  try { window.sessionStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function getRexaAvailability(): RexaAvailability {
  return typeof window === 'undefined' ? 'unknown' : fromStorage();
}

export function useRexaAvailability(): RexaAvailability {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    getRexaAvailability,
    () => 'unknown',
  );
}

/** Tests only. */
export function _resetRexaAvailability(): void {
  state = 'unknown';
  read = false;
  listeners.clear();
}
