/**
 * When App lock covers the app. Pure, no React and no phone calls: tests/appLock.test.ts.
 *
 *   - at start-up, when it is on;
 *   - never on the screens that clock someone in or out, or stop an alarm
 *     (openWhileLocked): those must always work, phone lock or not;
 *   - after a minute or more away (a quick look at another app does not lock);
 *   - the camera, a file picker or the share sheet are part of the work here, so
 *     coming back from one of those locks only after TRIP_LOCK_AFTER_MS.
 */
export const LOCK_AFTER_MS = 60_000;
export const TRIP_LOCK_AFTER_MS = 10 * 60_000;
/** The share sheet answers at once on Android, before the app is even left: a trip counts for this long after it starts. */
export const TRIP_START_MS = 10_000;

/** Today (clock in / out), the face check and its set-up, and the alarm: always open. Exact paths, so nothing else slips through. */
const ALWAYS_OPEN = ['/', '/index', '/face/check', '/face/consent', '/alarm'];
export const openWhileLocked = (pathname: string): boolean => ALWAYS_OPEN.includes(pathname);

export type Away = { leftAt: number; trip: boolean } | null;

export function shouldLock(o: { enabled: boolean; away: Away; now: number }): boolean {
  if (!o.enabled || !o.away) return false;
  const gone = o.now - o.away.leftAt;
  // The phone's clock was turned back while away: how long is unknown, so ask.
  if (gone < 0) return true;
  return gone >= (o.away.trip ? TRIP_LOCK_AFTER_MS : LOCK_AFTER_MS);
}

/** What the phone can do about a lock: 'none' = no fingerprint, face or screen lock set up; 'missing' = this build has no lock support. */
export type LockSupport = 'ready' | 'none' | 'missing' | 'unknown';

/** Turning App lock on: the line to show when it cannot be, or null when it can. */
export function cannotTurnOn(s: LockSupport): string | null {
  if (s === 'none') return 'This phone has no fingerprint, face or screen lock set up. Set one up in the phone’s settings first, then turn on App lock.';
  if (s === 'missing') return 'App lock needs the newest version of this app. Update it, then try again.';
  if (s === 'unknown') return 'Could not check this phone’s screen lock. Please try again.';
  return null;
}

/**
 * What to do when the lock screen shows. A phone whose screen lock was removed
 * after App lock was turned on can never pass the check, so it opens and the
 * setting goes off rather than shutting the person out.
 */
export function unlockStep(s: LockSupport): 'ask' | 'open_and_turn_off' {
  return s === 'none' || s === 'missing' ? 'open_and_turn_off' : 'ask';
}

// ── trips out of the app that belong to the work (camera, files, share) ──────

let inFlight = 0;
let lastStart = -Infinity;

/** Runs something that leaves the app for a moment: `onTrip(() => ImagePicker.launchCameraAsync())`. */
export async function onTrip<R>(run: () => Promise<R>): Promise<R> {
  inFlight += 1;
  lastStart = Date.now();
  try {
    return await run();
  } finally {
    inFlight -= 1;
  }
}

export function tripNow(now: number = Date.now()): boolean {
  return inFlight > 0 || (now >= lastStart && now - lastStart < TRIP_START_MS);
}

/** Tests only. */
export function _resetTrips() { inFlight = 0; lastStart = -Infinity; }
