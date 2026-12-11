/**
 * The app's own alert chime (assets/sounds/alert.wav, made by
 * scripts/make-alert-sound.mjs), played at the volume chosen in Settings.
 *
 * An app cannot set the phone's main volume: this volume is a share of
 * whatever the phone's media volume is. Fails soft — web, Expo Go without the
 * module, or an audio error just means no chime. Honours the iPhone silent
 * switch and mixes with (never stops) the supplier's music or a call.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type AudioModule = typeof import('expo-audio');
type Player = ReturnType<AudioModule['createAudioPlayer']>;

const CHIME = require('../../assets/sounds/alert.wav');

let audio: AudioModule | null | undefined;
let player: Player | null = null;

function load(): AudioModule | null {
  if (audio !== undefined) return audio;
  audio = null;
  if (Platform.OS === 'web' || requireOptionalNativeModule('ExpoAudio') == null) return audio;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    audio = require('expo-audio') as AudioModule;
    void audio.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false }).catch(() => {});
  } catch {
    audio = null;
  }
  return audio;
}

/** Play the chime at `volume` (0–100). Returns false when this phone/build cannot play it. */
export function playAlert(volume: number): boolean {
  if (volume <= 0) return true;
  const A = load();
  if (!A) return false;
  try {
    player ??= A.createAudioPlayer(CHIME);
    player.volume = Math.max(0, Math.min(1, volume / 100));
    void player.seekTo(0).then(() => player?.play()).catch(() => {});
    return true;
  } catch {
    return false;
  }
}
