/**
 * The app's own sounds, at the volume chosen in Settings:
 *   sent     — a soft pop when a message reaches the server
 *   message  — a ding for a new message while RV Chats is open (instead of the
 *              phone's notification sound, which the app cannot set the volume of)
 *
 * What an app CANNOT do: change the phone's media / ringer / notification
 * volume. Calls ring and closed-app notifications sound at the phone's own
 * volume; Settings says so.
 *
 * Never plays during a call (it would fight the call's audio), never throws,
 * and does nothing on an APK built without expo-audio's native half.
 */
import { Platform } from 'react-native';
import { hasNativeModule } from '../lib/nativeModule';
import { selectionHaptic } from '../chat/haptics';
import { getSettings, type Settings } from './settings';

export type SoundName = 'sent' | 'message';

const SOURCES: Record<SoundName, number> = {
  sent: require('../../assets/sounds/send.wav'),
  message: require('../../assets/sounds/message.wav'),
};

/** Two new messages within this window ding once. */
export const MESSAGE_GAP_MS = 1500;

type Player = { volume: number; seekTo: (s: number) => Promise<void> | void; play: () => void };
type Audio = { createAudioPlayer: (source: number) => Player };

let inCall = false;
let lastMessageAt = -Infinity;
let audio: Audio | null | undefined;
const players = new Map<SoundName, Player>();

/** CallProvider: while a call is ringing or live, the app stays quiet. */
export function setInCall(on: boolean): void {
  inCall = on;
}

/** Pure: should this sound play now? */
export function shouldPlay(
  name: SoundName,
  s: Pick<Settings, 'sounds'>,
  state: { inCall: boolean; now: number; lastMessageAt: number },
): boolean {
  if (!s.sounds || state.inCall) return false;
  if (name === 'message' && state.now - state.lastMessageAt < MESSAGE_GAP_MS) return false;
  return true;
}

function loadAudio(): Audio | null {
  if (audio !== undefined) return audio;
  audio = null;
  if (Platform.OS !== 'web' && !hasNativeModule('ExpoAudio')) return audio;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    audio = require('expo-audio') as Audio;
  } catch {
    audio = null;
  }
  return audio;
}

function player(name: SoundName): Player | null {
  const a = loadAudio();
  if (!a) return null;
  let p = players.get(name);
  if (!p) {
    p = a.createAudioPlayer(SOURCES[name]);
    players.set(name, p);
  }
  return p;
}

/** Plays a sound at the Settings volume (ignores the on/off switch when `force`, for "Test sound"). */
export function playSound(name: SoundName, { force = false }: { force?: boolean } = {}): void {
  const s = getSettings();
  const now = Date.now();
  if (!force && !shouldPlay(name, s, { inCall, now, lastMessageAt })) return;
  if (force && inCall) return;
  if (name === 'message') lastMessageAt = now;
  try {
    const p = player(name);
    if (!p) return;
    p.volume = s.volume;
    void Promise.resolve(p.seekTo(0)).catch(() => {});
    p.play();
  } catch {
    // A sound is never worth an error.
  }
}

/** A new message while the app is open: the ding, plus a buzz if vibration is on. */
export function newMessageCue(): void {
  playSound('message');
  if (getSettings().vibration && !inCall) selectionHaptic();
}
