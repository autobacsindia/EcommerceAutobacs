/**
 * The alarm tone: the built-in one, or 10 seconds of a song the person picks
 * from their phone (Android). The cut clip lives in the app's own files and
 * never leaves the phone.
 *
 * Android fixes a notification channel's sound when the channel is made, so a
 * new tone means a new channel id; the old one is deleted and every pending
 * alarm is set again on the new channel (AlarmProvider.resync).
 */
import { Platform } from 'react-native';
import AlarmTone from '../../modules/alarm-tone';
import { fileStore } from '../punch/storage';

/** The channel every alarm used before custom tones (built-in alarm.wav). */
export const DEFAULT_CHANNEL = 'attendance-alarm';
export const CHANNEL_NAME = 'Attendance alarms';
export const CLIP_MS = 10_000;

export type SavedTone = {
  channelId: string;
  clipUri: string;
  songName: string;
  startMs: number;
};

const TONE_STORE = 'alarm-tone.v1';
let cache: SavedTone | null | undefined;

export const toneSupported = () => Platform.OS === 'android' && !!AlarmTone;

export async function savedTone(): Promise<SavedTone | null> {
  if (cache === undefined) cache = toneSupported() ? await fileStore.read<SavedTone>(TONE_STORE) : null;
  return cache;
}

/** The channel alarms are scheduled on right now. */
export async function alarmChannelId(): Promise<string> {
  return (await savedTone())?.channelId ?? DEFAULT_CHANNEL;
}

/** The latest start that still leaves a full clip (0 for a song shorter than one). */
export function maxStart(durationMs: number, clipMs = CLIP_MS): number {
  return Math.max(0, Math.floor(durationMs - clipMs));
}

/** Clamp a chosen start into the song, whole seconds. */
export function clampStart(ms: number, durationMs: number, clipMs = CLIP_MS): number {
  const s = Math.round(ms / 1000) * 1000;
  return Math.min(Math.max(0, s), maxStart(durationMs, clipMs));
}

/** "1:05" */
export function mmss(ms: number): string {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Cut the clip and make it the alarm sound. Returns the saved tone. */
export async function applySong(sourceUri: string, songName: string, startMs: number, vibration: number[]): Promise<SavedTone> {
  if (!AlarmTone) throw new Error('Picking a tone needs the newest app.');
  const before = await savedTone();
  const clipUri = await AlarmTone.makeClip(sourceUri, startMs, CLIP_MS);
  const channelId = `${DEFAULT_CHANNEL}-${Date.now()}`;
  await AlarmTone.setChannel(channelId, CHANNEL_NAME, clipUri, vibration, [DEFAULT_CHANNEL, ...(before ? [before.channelId] : [])]);
  const tone: SavedTone = { channelId, clipUri, songName, startMs };
  await fileStore.write(TONE_STORE, tone);
  cache = tone;
  return tone;
}

/** Back to the built-in alarm tone. */
export async function applyBuiltIn(vibration: number[]): Promise<void> {
  const before = await savedTone();
  if (!before || !AlarmTone) return;
  await AlarmTone.setChannel(DEFAULT_CHANNEL, CHANNEL_NAME, null, vibration, [before.channelId]);
  await fileStore.write(TONE_STORE, null);
  cache = null;
}
