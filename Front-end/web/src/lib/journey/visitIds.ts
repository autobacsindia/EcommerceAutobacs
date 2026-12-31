/**
 * Which visit this is, and (only after a yes) which visitor.
 *
 * Both are random ids that mean nothing outside our own reports. A visit ends after 30
 * minutes without activity; the server uses the same rule (Back-end config/journey.js).
 * After a yes they are saved in the browser, so tabs share one visit. Without a yes they
 * live in this page's memory only and are gone on reload.
 */
import { safeLocal } from '@/lib/safeStorage';
import { visitChoice } from './choice';

export const VISIT_KEY = 'ab-visit';
export const IDLE_MS = 30 * 60_000;
/** Someone who stays away this long is a new visitor: we no longer hold their visits. */
const FORGET_MS = 90 * 24 * 60 * 60_000;

interface Saved { visitor: string; visit: string; last: number; returning: boolean }
export interface VisitIds { visit: string; visitor: string | null; returning: boolean }

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
export const randomId = (length: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => ALPHABET[b & 63]).join('');

let memory: { visit: string; last: number } | null = null;

const saved = (): Saved | null => {
  const s = safeLocal.getJSON<Saved | null>(VISIT_KEY, null);
  return s && typeof s.visitor === 'string' && typeof s.visit === 'string' && Number.isFinite(s.last) ? s : null;
};

/** The visit an event at `now` belongs to; starts a new one when the last has ended. */
export function currentVisit(now = Date.now()): VisitIds {
  const alive = memory && now - memory.last < IDLE_MS ? memory.visit : null;
  if (visitChoice() !== 'yes') {
    memory = { visit: alive ?? randomId(16), last: now };
    return { visit: memory.visit, visitor: null, returning: false };
  }
  const before = saved();
  let next: Saved;
  if (!before || now - before.last > FORGET_MS) {
    next = { visitor: randomId(16), visit: alive ?? randomId(16), last: now, returning: false };
  } else if (now - before.last < IDLE_MS) {
    next = { ...before, last: now };
  } else {
    next = { visitor: before.visitor, visit: randomId(16), last: now, returning: true };
  }
  safeLocal.setJSON(VISIT_KEY, next);
  // Storage blocked: this page is still one visit.
  memory = { visit: next.visit, last: now };
  return { visit: next.visit, visitor: next.visitor, returning: next.returning };
}

/** They said no: take the saved ids away. Returns what they were, so the server can forget too. */
export function forgetVisit(): { visitor: string; visit: string } | null {
  const before = saved();
  safeLocal.remove(VISIT_KEY);
  return before && { visitor: before.visitor, visit: before.visit };
}

/** Tests only. */
export function resetVisit(): void { memory = null; }
