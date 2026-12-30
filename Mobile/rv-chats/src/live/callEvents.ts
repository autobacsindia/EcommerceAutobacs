/**
 * Call events from the live chat stream, handed to the call controller
 * (src/calls/CallProvider.tsx) without the stream knowing anything about calls.
 *
 * Also the one switch that keeps the stream open while the app is in the
 * background: during a call the other side's connection details still arrive
 * over it, so closing it (as we do for chat, where push takes over) would
 * strand a call that is still being set up.
 */
type Listener = (ev: unknown) => void;

const eventListeners = new Set<Listener>();
const connectListeners = new Set<() => void>();
let keepAlive = false;
let streamLive = false;
const keepAliveListeners = new Set<(on: boolean) => void>();

export function onCallEvent(fn: Listener): () => void {
  eventListeners.add(fn);
  return () => {
    eventListeners.delete(fn);
  };
}

/** Called after every (re)connect of the stream — events sent during a gap are gone. */
export function onStreamConnect(fn: () => void): () => void {
  connectListeners.add(fn);
  return () => {
    connectListeners.delete(fn);
  };
}

export function isCallEvent(ev: unknown): boolean {
  const t = (ev as { type?: unknown } | null)?.type;
  return typeof t === 'string' && t.startsWith('call.');
}

export function emitCallEvent(ev: unknown): void {
  eventListeners.forEach((l) => {
    try {
      l(ev);
    } catch (err) {
      console.warn('[call] event handler failed', err);
    }
  });
}

export function emitStreamConnect(): void {
  streamLive = true;
  connectListeners.forEach((l) => {
    try {
      l();
    } catch (err) {
      console.warn('[call] connect handler failed', err);
    }
  });
}

/** The stream closed or dropped: nothing sent from here on arrives until it connects again. */
export function emitStreamDrop(): void {
  streamLive = false;
}

/**
 * Resolves once the stream is live, or after `ms` with false. A call answered
 * from outside the app must wait for it: the caller sends its connection offer
 * the moment it hears "answered", and one sent before the stream is open is lost.
 */
export function streamReady(ms: number): Promise<boolean> {
  if (streamLive) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (live: boolean) => {
      clearTimeout(timer);
      off();
      resolve(live);
    };
    const timer = setTimeout(() => done(false), ms);
    const off = onStreamConnect(() => done(true));
  });
}

/** Keep the stream open in the background (a call is ringing or going on). */
export function setCallKeepAlive(on: boolean): void {
  if (on === keepAlive) return;
  keepAlive = on;
  keepAliveListeners.forEach((l) => l(on));
}

export function onKeepAliveChange(fn: (on: boolean) => void): () => void {
  keepAliveListeners.add(fn);
  return () => {
    keepAliveListeners.delete(fn);
  };
}

export function callKeepAlive(): boolean {
  return keepAlive;
}
