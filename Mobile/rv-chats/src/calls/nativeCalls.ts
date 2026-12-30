/**
 * The app's own native call pieces (modules/rv-calls, Android, version 1.9.0 on):
 *   - an incoming call full screen on a locked phone, with the app closed;
 *   - a call that carries on with the screen off or another app open.
 *
 * The same JavaScript also runs on 1.8.0 and older, on iPhone and in the web
 * preview, where the native half does not exist. There every function here does
 * nothing and calls work exactly as they did (tests/nativeCalls.test.ts).
 */
import { AppRegistry, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { useSyncExternalStore } from 'react';

type What = 'ring' | 'answer' | 'hangup' | 'lock';

interface RvCalls {
  configure(apiUrl: string | null): void;
  takeAnswer(): string | null;
  isOverLock(): boolean;
  leaveLock(): Promise<void>;
  stopRing(callId: string): void;
  showCall(name: string, video: boolean, since: number): Promise<boolean>;
  beat(): void;
  endCall(): Promise<void>;
  fullScreen(): 'on' | 'off';
  openFullScreenSettings(): Promise<void>;
  addListener(event: 'call', fn: (e: { what: What }) => void): { remove(): void };
}

function load(): RvCalls | null {
  if (Platform.OS !== 'android') return null;
  try {
    return requireOptionalNativeModule<RvCalls>('RvCalls');
  } catch {
    return null;
  }
}
const native = load();

/** Does this installed app have the native call pieces? */
export const hasNativeCalls = native != null;

/** A native hiccup must never break the call itself. */
function safely<T>(fallback: T, fn: (m: RvCalls) => T): T {
  if (!native) return fallback;
  try {
    return fn(native);
  } catch (err) {
    console.warn('[call] native', err);
    return fallback;
  }
}
const quietly = (p: Promise<unknown> | undefined) => void p?.catch((err) => console.warn('[call] native', err));

// While this "task" runs, React Native keeps the app's timers going in the
// background; the native side starts it with a call and ends it with the call.
if (native) AppRegistry.registerHeadlessTask('RvCall', () => () => new Promise<void>(() => {}));

/** Signed in (the server's address) or out (null): may calls be drawn natively? */
export const setNativeCallServer = (apiUrl: string | null): void => safely(undefined, (m) => m.configure(apiUrl));

/** The call whose Answer was pressed outside the app, once. */
export const takeNativeAnswer = (): string | null => safely(null, (m) => m.takeAnswer());

/** The call is on this app's own screen, or over: take the native ring down. */
export const stopNativeRing = (callId: string): void => safely(undefined, (m) => m.stopRing(callId));

/** Show "call in progress" and keep the call alive in the background. `since` = when it connected. */
export const showNativeCall = (name: string, video: boolean, since: number | null): void =>
  safely(undefined, (m) => quietly(m.showCall(name, video, since ?? 0)));
export const beatNativeCall = (): void => safely(undefined, (m) => m.beat());
export const endNativeCall = (): void => safely(undefined, (m) => quietly(m.endCall()));

export function onNativeCall(what: What, fn: () => void): () => void {
  const sub = safely(null, (m) => m.addListener('call', (e) => {
    if (e.what === what) fn();
  }));
  return () => sub?.remove();
}

/** The app is showing above the lock screen, for a call answered there. Only the call may be drawn. */
export const isOverLock = (): boolean => safely(false, (m) => m.isOverLock());
export const useOverLock = (): boolean =>
  useSyncExternalStore((changed) => onNativeCall('lock', changed), isOverLock, () => false);
export const leaveLock = (): void => safely(undefined, (m) => quietly(m.leaveLock()));

/** 'off': Android will not open a call full screen on a locked phone (its own switch, Android 14+). */
export const fullScreenCalls = (): 'on' | 'off' | 'none' => safely<'on' | 'off' | 'none'>('none', (m) => m.fullScreen());
export const openFullScreenCallSettings = (): void => safely(undefined, (m) => quietly(m.openFullScreenSettings()));
