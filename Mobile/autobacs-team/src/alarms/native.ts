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
import AlarmTone from '../../modules/alarm-tone';
import { settingsStore } from '../settings';
import { ALARM_CHANNEL_BASE, alarmChannelSpec, type AlarmChannelSpec } from '../settings/model';
import { clipAtVolume } from './quietCopy';
import { CHANNEL_NAME, DEFAULT_CHANNEL, savedTone } from './tone';

export const ALARM_CHANNEL = DEFAULT_CHANNEL;
export const ALARM_SOUND = 'alarm.wav';
/** Strong, long vibration: ~11 s of buzz/pause (Android pattern, ms). */
export const ALARM_VIBRATION = [0, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900, 400, 900];
const PREFIX = 'alarm-';

/** The channel last made (or checked) this run, so each alarm does not redo it. */
let ready: { id: string; done: Promise<void> } | null = null;
/** Channels are made one at a time: each removes the others, so two at once (a dragged slider) could remove the newer one. */
let making: Promise<void> = Promise.resolve();
/** Alarms are replaced one list at a time, so an older list cannot land after a newer one, on a removed channel. */
let scheduling: Promise<unknown> = Promise.resolve();

/** The sound and vibration alarms use now (Settings + picked tone). */
export async function currentAlarmSpec(): Promise<AlarmChannelSpec> {
  const tone = await savedTone();
  return alarmChannelSpec(await settingsStore.load(), tone?.channelId ?? null);
}

/**
 * The Android channel for the current settings. A channel's sound and
 * vibration are fixed when it is made, so every mix has its own id
 * (src/settings/model.ts alarmChannelSpec); the other alarm channels are
 * removed so the phone's settings list shows one.
 */
export async function ensureAlarmChannel(): Promise<string> {
  const N = notifications();
  const spec = await currentAlarmSpec();
  if (!N || Platform.OS !== 'android') return spec.id;
  if (ready?.id !== spec.id) {
    const make = async () => {
      if (!(await N.getNotificationChannelAsync(spec.id).catch(() => null))) {
        const tone = spec.song ? await savedTone() : null;
        if (tone && AlarmTone) {
          await AlarmTone.setChannel(spec.id, CHANNEL_NAME, await clipAtVolume(tone.clipUri, spec.songVolume ?? 100), spec.vibration ? ALARM_VIBRATION : [], []);
        } else {
          await N.setNotificationChannelAsync(spec.id, {
            name: CHANNEL_NAME,
            description: 'Clock-in, clock-out, break and work-site alarms',
            importance: N.AndroidImportance.MAX,
            sound: spec.sound,
            ...(spec.vibration ? { vibrationPattern: ALARM_VIBRATION } : {}),
            enableVibrate: spec.vibration,
            bypassDnd: true,
            lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC,
            audioAttributes: { usage: N.AndroidAudioUsage.ALARM, contentType: N.AndroidAudioContentType.SONIFICATION },
          });
        }
      }
      const all = await N.getNotificationChannelsAsync().catch(() => []);
      for (const c of all) {
        if (c.id.startsWith(ALARM_CHANNEL_BASE) && c.id !== spec.id) await N.deleteNotificationChannelAsync(c.id).catch(() => {});
      }
    };
    const mine = { id: spec.id, done: Promise.resolve() };
    mine.done = making.then(make).catch(() => {
      if (ready === mine) ready = null;
    });
    making = mine.done;
    ready = mine;
  }
  await ready.done;
  return spec.id;
}

function content(spec: AlarmChannelSpec, kind: RingKind, title: string, body: string, extra: Record<string, string> = {}) {
  const N = notifications();
  return {
    title,
    body,
    // iPhone and old Android read these; newer Android uses the channel's.
    sound: spec.song ? ALARM_SOUND : spec.sound ?? false,
    ...(spec.vibration ? { vibrate: ALARM_VIBRATION } : {}),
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
export function scheduleRings(rings: Ring[]): Promise<number> {
  const run = scheduling.then(() => replaceRings(rings));
  scheduling = run.catch(() => {});
  return run;
}

async function replaceRings(rings: Ring[]): Promise<number> {
  const N = notifications();
  if (!N) return 0;
  const channelId = await ensureAlarmChannel();
  const spec = await currentAlarmSpec();
  const keep = new Set(rings.map((r) => r.id));
  for (const id of await pendingAlarmIds()) {
    if (!keep.has(id)) await N.cancelScheduledNotificationAsync(id).catch(() => {});
  }
  let n = 0;
  for (const r of rings) {
    try {
      await N.scheduleNotificationAsync({
        identifier: r.id,
        content: content(spec, r.kind, r.title, r.body),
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
    content: content(await currentAlarmSpec(), kind, title, body, extra),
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
