/**
 * App-wide "can we reach the server?" signal.
 *
 * No extra native module: the API client already knows the answer. A request
 * that could not connect at all (no signal, flight mode, captive Wi-Fi) marks
 * us offline — a merely slow server does not; the next response of any kind — even a 404 —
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

/** Test hook: back to the launch state. */
export function __resetConnectivity(): void {
  online = true;
  listeners.clear();
}
