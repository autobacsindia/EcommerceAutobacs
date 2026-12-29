/**
 * App-wide "can we reach the server?" signal.
 *
 * No extra native module: the API client already knows the answer. A request
 * that could not connect at all (no signal, flight mode, captive Wi-Fi), and a
 * check that failed too, marks us offline — a merely slow server does not; the next response of any kind — even a 404 —
 * proves the network is back and marks us online again.
 *
 * The OfflineBanner (src/ui/OfflineBanner.tsx) reads this with useSyncExternalStore and, while offline,
 * re-runs the screen's queries so it clears itself as soon as a request lands.
 */

type Listener = () => void;

let online = true;
const listeners = new Set<Listener>();

function set(next: boolean) {
  if (next === online) return;
  online = next;
  listeners.forEach((l) => l());
}

/** A request could not reach the server at all. */
export function reportNetworkFailure(): void {
  set(false);
}

/** The server answered (any status). */
export function reportNetworkSuccess(): void {
  set(true);
}

export function isOnline(): boolean {
  return online;
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How long to wait before asking again: a phone just woken up needs a moment to get its network back. */
export const SECOND_LOOK_MS = 1_500;
let looking: Promise<boolean> | null = null;

/**
 * A request failed on the phone. Is the connection really gone? One failed
 * request is not proof: the phone may have been unable to build it (a photo that
 * is gone), or a connection left over from before the app slept was cut. So ask
 * the server itself, twice, before anyone is told "You're offline". Requests that
 * fail together share one check; while already offline there is nothing to check.
 */
export function serverStillAnswers(ping: () => Promise<boolean>, waitMs: number = SECOND_LOOK_MS): Promise<boolean> {
  if (!online) return Promise.resolve(false);
  if (!looking) {
    const ask = () => ping().catch(() => false);
    looking = (async () => {
      if (await ask()) return true;
      await new Promise((r) => setTimeout(r, waitMs));
      return ask();
    })().finally(() => {
      looking = null;
    });
  }
  return looking;
}

/** Try a failed read once more, except when the server asked us to slow down (429). */
export function retryOnce(failures: number, err: unknown): boolean {
  return failures < 1 && (err as { status?: number } | null)?.status !== 429;
}

/** The least time between two "we are back online" catch-ups. */
export const BACK_ONLINE_GAP_MS = 30_000;

/**
 * Run a catch-up when the connection comes back, at most once per `gapMs`. A
 * signal that comes and goes gets one more run at the end of the gap, so nothing
 * is missed and the server is never flooded (29 Dec 2026: 6 requests a second).
 */
export function onBackOnline(run: () => void, gapMs: number = BACK_ONLINE_GAP_MS, now: () => number = Date.now): () => void {
  let was = online;
  let last = -Infinity;
  let later: ReturnType<typeof setTimeout> | null = null;
  const go = () => {
    later = null;
    if (!online) return; // the next return of the signal runs it
    last = now();
    run();
  };
  const off = subscribe(() => {
    const back = online && !was;
    was = online;
    if (!back || later) return;
    const wait = last + gapMs - now();
    if (wait <= 0) go();
    else later = setTimeout(go, wait);
  });
  return () => {
    off();
    if (later) clearTimeout(later);
  };
}

/** Test hook: back to the launch state. */
export function __resetConnectivity(): void {
  online = true;
  looking = null;
  listeners.clear();
}
