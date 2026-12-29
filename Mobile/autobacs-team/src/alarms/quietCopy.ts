/**
 * "Alarm volume" for a picked song. Android has no volume per alarm, so a
 * quieter alarm is a quieter FILE: the built-in tone ships with its copies
 * (assets/sounds/alarm_25|50|75.wav), and a song's 10-second clip gets its copy
 * made here, on the phone, beside the clip. The clip itself is never changed,
 * so moving the slider up again loses nothing. makeClip (native) clears the
 * folder when a new song is picked.
 */
import { File } from 'expo-file-system';
import type { VolumeLevel } from '../settings/model';

/** The same steps as the built-in tone's quieter copies. */
export const GAIN: Record<VolumeLevel, number> = { 25: 0.2, 50: 0.4, 75: 0.65, 100: 1 };
/** ClipMaker.kt always writes this header, then 16-bit samples. */
const HEADER = 44;

/** A copy of a 16-bit PCM WAV with every sample scaled by `gain`. */
export function quieterWav(wav: Uint8Array, gain: number): Uint8Array {
  const tag = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
  if (wav.length <= HEADER || tag(0) !== 'RIFF' || tag(36) !== 'data' || wav[34] !== 16) throw new Error('Not an alarm clip.');
  const out = wav.slice(); // its own buffer, so the samples are aligned
  const samples = new Int16Array(out.buffer, HEADER, (out.length - HEADER) >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return out;
}

/** The file that plays `clipUri` at this volume. Any problem → the clip itself: too loud beats silent. */
export async function clipAtVolume(clipUri: string, level: VolumeLevel): Promise<string> {
  if (level === 100) return clipUri;
  try {
    const clip = new File(clipUri);
    const copy = new File(clipUri.replace(/\.wav$/, `-v${level}.wav`));
    if (copy.uri === clip.uri) return clipUri;
    // A different size = the app closed while writing it: make it again.
    if (!copy.exists || copy.size !== clip.size) {
      const quiet = quieterWav(await clip.bytes(), GAIN[level]);
      if (!copy.exists) copy.create();
      copy.write(quiet);
    }
    return copy.uri;
  } catch {
    return clipUri;
  }
}
