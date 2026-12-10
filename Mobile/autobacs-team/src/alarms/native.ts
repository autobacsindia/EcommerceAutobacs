/**
 * The alarm on the phone: a 12-second alarm tone (assets/sounds/alarm.wav,
 * made for this app — no licence) with a long vibration, on its own Android
 * channel that plays on the ALARM stream, so it is heard even on silent.
 *
 *   scheduleRings(rings)  replace every pending alarm with this list
 *   ringNow(kind, ...)    ring at once (left the work site)
 *   cancelRings(kind?)    drop pending alarms (all, or one kind)
 *   testRing()            "Play a test alarm" on the Me screen
 *
 * Fails soft: on web, Expo Go or without notification permission nothing
 * rings; the server still tells the team head when nobody answers.
 */
import { Platform } from 'react-native';
import type { RingKind } from '../api/types';
import { notifications } from '../push/push';
import type { Ring } from './plan';
import { alarmChannelId, DEFAULT_CHANNEL } from './tone';

export const ALARM_CHANNEL = DEFAULT_CHANNEL;
export const ALARM_SOUND = 'alarm.wav';
/** Strong, long vibration: ~11 s of buzz/pause (Android pattern, ms). */
export const ALARM_VIBRATION = [0, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900];
const PREFIX = 'alarm-';

let channelReady: Promise<void> | null = null;

/** The Android channel. Its sound is fixed at creation, so the id is never reused for another sound. */
export async function ensureAlarmChannel(): Promise<string> {
  const N = notifications();
  if (!N || Platform.OS !== 'android') return ALARM_CHANNEL;
  // A picked tone has its own channel, made when it was chosen (src/alarms/tone.ts).
  const id = await alarmChannelId();
  if (id !== ALARM_CHANNEL) return id;
  channelReady ??= N.setNotificationChannelAsync(ALARM_CHANNEL, {
    name: 'Attendance alarms',
    description: 'Clock-in, clock-out, break and work-site alarms',
    importance: N.AndroidImportance.MAX,
    sound: ALARM_SOUND,
    vibrationPattern: ALARM_VIBRATION,
    enableVibrate: true,
    bypassDnd: true,
    lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC,
    audioAttributes: { usage: N.AndroidAudioUsage.ALARM, contentType: N.AndroidAudioContentType.SONIFICATION },
  })
    .then(() => undefined)
    .catch(() => {
      channelReady = null;
    });
  await channelReady;
  return ALARM_CHANNEL;
}

function content(kind: RingKind, title: string, body: string, extra: Record<string, string> = {}) {
  const N = notifications();
  return {
    title,
    body,
    sound: ALARM_SOUND,
    vibrate: ALARM_VIBRATION,
    priority: N?.AndroidNotificationPriority.MAX,
    // iOS: break through a Focus where allowed (time-sensitive needs no special approval).
    interruptionLevel: 'timeSensitive' as const,
    data: { alarm: 'true', kind, path: `/alarm?kind=${kind}`, ...extra },
  };
}

/** Alarms the app scheduled (by identifier prefix). */
async function pendingAlarmIds(kind?: RingKind): Promise<string[]> {
  const N = notifications();
  if (!N) return [];
  const all = await N.getAllScheduledNotificationsAsync().catch(() => []);
  return all.map((n) => n.identifier).filter((id) => id.startsWith(kind ? `${PREFIX}${kind}-` : PREFIX));
}

/** Replace every pending alarm with `rings`. Returns how many are scheduled. */
export async function scheduleRings(rings: Ring[]): Promise<number> {
  const N = notifications();
  if (!N) return 0;
  const channelId = await ensureAlarmChannel();
  const keep = new Set(rings.map((r) => r.id));
  for (const id of await pendingAlarmIds()) {
    if (!keep.has(id)) await N.cancelScheduledNotificationAsync(id).catch(() => {});
  }
  let n = 0;
  for (const r of rings) {
    try {
      await N.scheduleNotificationAsync({
        identifier: r.id,
        content: content(r.kind, r.title, r.body),
        trigger: {
          type: N.SchedulableTriggerInputTypes.DATE,
          date: r.at,
          channelId,
          // setAlarmClock(): never deferred for battery (needs SCHEDULE_EXACT_ALARM; else best effort).
          delivery: 'alarmClock',
        },
      });
      n += 1;
    } catch {
      // A phone that refuses one alarm still gets the rest.
    }
  }
  return n;
}

export async function cancelRings(kind?: RingKind): Promise<void> {
  const N = notifications();
  if (!N) return;
  for (const id of await pendingAlarmIds(kind)) await N.cancelScheduledNotificationAsync(id).catch(() => {});
}

/** Ring right now (left the work site). `clientId` ties the answer to the stored event. */
export async function ringNow(kind: RingKind, title: string, body: string, extra: Record<string, string> = {}): Promise<void> {
  const N = notifications();
  if (!N) return;
  const channelId = await ensureAlarmChannel();
  await N.scheduleNotificationAsync({
    content: content(kind, title, body, extra),
    trigger: Platform.OS === 'android' ? { channelId } : null,
  }).catch(() => {});
}

/** Stop a ringing alarm: clear the shown alarm notifications (Android stops their sound with them). */
export async function silenceShown(): Promise<void> {
  const N = notifications();
  if (!N) return;
  const shown = await N.getPresentedNotificationsAsync().catch(() => []);
  for (const n of shown) {
    if ((n.request.content.data as { alarm?: string } | undefined)?.alarm === 'true') {
      await N.dismissNotificationAsync(n.request.identifier).catch(() => {});
    }
  }
}

export function testRing(): Promise<void> {
  return ringNow('clock_in', 'Test alarm', 'This is how attendance alarms sound. Tap to close.', { test: 'true' });
}

/**
 * Can alarms ring ON TIME? Android 14+ turns "Alarms & reminders" off for a
 * newly installed app, and then every scheduled alarm becomes a "some time
 * later" one that a phone in a pocket can hold back long past the moment — the
 * break-over alarm being the one people notice. 'granted' on iOS / old Android.
 */
export async function exactAlarmStatus(): Promise<'granted' | 'denied' | 'unsupported'> {
  const N = notifications();
  if (!N) return 'unsupported';
  if (Platform.OS !== 'android') return 'granted';
  try {
    return (await N.getExactAlarmPermissionsAsync()).granted ? 'granted' : 'denied';
  } catch {
    return 'granted'; // an older runtime without the call: nothing to ask
  }
}

/** Opens the "Alarms & reminders" switch for this app; resolves on return. */
export async function askExactAlarms(): Promise<boolean> {
  const N = notifications();
  if (!N || Platform.OS !== 'android') return true;
  try {
    return (await N.requestExactAlarmPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** Can this phone ring at all? ('unsupported' on web / Expo Go.) */
export async function alarmPermission(): Promise<'granted' | 'denied' | 'unsupported'> {
  const N = notifications();
  if (!N) return 'unsupported';
  try {
    let { status } = await N.getPermissionsAsync();
    if (status !== 'granted') status = (await N.requestPermissionsAsync()).status;
    return status === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}
