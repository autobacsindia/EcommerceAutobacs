/**
 * The timing rules of a quick clock-in, kept apart from the screen so they can
 * be tested without a camera.
 *
 * Measured on staff phones, 26–29 Dec 2026 (47 punches): 4.4 s typical and up
 * to 13 s between "camera open" and "photo at the server", mostly because the
 * photo waited for a fresh GPS reading.
 */
import { fenceSign, type Fix } from '../lib/geofence';
import type { WorkSite } from '../api/types';

/** From the camera opening to the photo: time to focus, set the brightness and face the phone. */
export const CAMERA_SETTLE_MS = 900;
/** A camera that has not opened by now will not (in use by another app, or broken). */
export const CAMERA_OPEN_LIMIT_MS = 12_000;
/**
 * Android: the size the camera takes. We send 720 x 960, so a 12–50 megapixel
 * picture was decoded, turned, saved, read and shrunk for nothing. A phone
 * without this exact size uses its nearest one.
 */
export const ANDROID_PICTURE_SIZE = '1280x960';

/** A reading this fresh (Today refreshes it every 5 s) is where the person is now. */
export const RECENT_FIX_MAX_AGE_MS = 10_000;
/** …and only a precise one; a rougher one is read again. */
export const RECENT_FIX_MAX_ACCURACY_M = 50;

export type SiteRules = { sites: WorkSite[]; anywhereAllowed?: boolean; maxAccuracyM?: number | null };

/**
 * May the punch use the reading the phone took a moment ago? Only when it is a
 * clear yes: precise, not from a fake-location app, and inside a work site.
 * Anything else gets a fresh reading, so a stale one never refuses anybody.
 * The server checks whichever reading is sent, exactly as before.
 */
export function recentFixIsEnough(fix: Fix, rules: SiteRules): boolean {
  if (fix.mocked || fix.accuracyM == null || fix.accuracyM > RECENT_FIX_MAX_ACCURACY_M) return false;
  const kind = fenceSign(fix, rules.sites, rules).kind;
  return kind === 'inside' || kind === 'anywhere';
}

export type CameraGate = {
  /** The camera reported it is open. */
  open(): void;
  /** The camera view went away (an answer is on screen); the next try waits for it again. */
  reset(): void;
  fail(message: string): void;
  /** Resolves once the camera has been open for `settleMs`. */
  settled(settleMs: number, limitMs?: number): Promise<void>;
};

export const CAMERA_FAILED = 'The camera did not open. Close other apps that use the camera, then try again.';

/** Lets the photo wait for the camera alone, while the check and the GPS run beside it. */
export function createCameraGate(now: () => number = Date.now): CameraGate {
  let openedAt: number | null = null;
  let error: string | null = null;
  let waiting: (() => void)[] = [];
  const wake = () => {
    const all = waiting;
    waiting = [];
    all.forEach((w) => w());
  };
  return {
    open() {
      error = null;
      openedAt ??= now();
      wake();
    },
    reset() {
      openedAt = null;
      error = null;
    },
    fail(message) {
      error = message;
      wake();
    },
    async settled(settleMs, limitMs = CAMERA_OPEN_LIMIT_MS) {
      if (openedAt === null && !error) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            error = CAMERA_FAILED;
            wake();
          }, limitMs);
          waiting.push(() => {
            clearTimeout(t);
            resolve();
          });
        });
      }
      if (error) throw new Error(error);
      const left = settleMs - (now() - (openedAt ?? now()));
      if (left > 0) await new Promise((r) => setTimeout(r, left));
    },
  };
}
