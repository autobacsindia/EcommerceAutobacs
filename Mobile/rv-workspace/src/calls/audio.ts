/**
 * The audio part, loaded only when this install has it.
 *
 * expo-audio is native. The same JavaScript also goes over the air to installs
 * built before it was added (1.5.0, 1.4.0, 1.3.2); there a plain top-level
 * `import 'expo-audio'` would crash the whole app at start. So nothing imports it
 * at the top: `audio()` checks for the native part first and returns null when it
 * is missing, and the screen keeps the "play it on RV web" line.
 * tests/recordingPlayer.test.ts holds this in place.
 *
 * Also here: only one recording plays at a time, and sign-out stops it.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type ExpoAudio = typeof import('expo-audio');
export type Player = ReturnType<ExpoAudio['createAudioPlayer']>;

let cached: ExpoAudio | null | undefined;

/** expo-audio, or null on the web and on installs without the native part. */
export function audio(): ExpoAudio | null {
  if (cached !== undefined) return cached;
  try {
    // The web build has no way to send the sign-in header with the audio.
    if (Platform.OS === 'web' || !requireOptionalNativeModule('ExpoAudio')) {
      cached = null;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cached = require('expo-audio') as ExpoAudio;
    }
  } catch {
    cached = null;
  }
  return cached;
}

/** For tests: forget the answer above. */
export function _resetAudio(): void {
  cached = undefined;
}

type Owner = { stop: () => void };
let current: Owner | null = null;

/** Starting one recording stops any other that is playing. */
export function claimPlayback(owner: Owner): void {
  if (current && current !== owner) {
    const prev = current;
    current = null;
    try { prev.stop(); } catch { /* already gone */ }
  }
  current = owner;
}

/** A player that stopped on its own lets go of its claim. */
export function releasePlayback(owner: Owner): void {
  if (current === owner) current = null;
}

/** Sign-out (or a dead session): stop whatever is playing. */
export function stopAllRecordings(): void {
  const prev = current;
  current = null;
  try { prev?.stop(); } catch { /* already gone */ }
}
