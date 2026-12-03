/**
 * Voice messages need expo-audio's native half. An APK built before it was
 * added (and reached by an over-the-air update) does not have it, so the voice
 * code is loaded only where the module exists — otherwise the app simply
 * offers no microphone and shows a voice message as a file.
 */
import { Platform } from 'react-native';
import { hasNativeModule } from '../lib/nativeModule';

type VoiceModule = typeof import('./voice');
let loaded: VoiceModule | null | undefined;

export function voice(): VoiceModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  // The web preview has expo-audio's browser version (no native half to miss).
  if (Platform.OS !== 'web' && !hasNativeModule('ExpoAudio')) return loaded;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('./voice') as VoiceModule;
  } catch {
    loaded = null;
  }
  return loaded;
}
