/**
 * "You left the work site" — the phone's own geofence (Android/iOS region
 * monitoring), watched only while clocked in and not on a break.
 *
 * Privacy: no route, no trail, nothing sent while inside. The phone itself
 * watches the circle; on the way out it saves ONE event (time only, no
 * location) and rings. Nothing is watched before clock-in, during a break or
 * after clock-out. Location never goes anywhere but our own server.
 *
 * The task is registered at start-up (index.js imports this file first),
 * because Android may wake the app in the background for it with no screen.
 */
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { newClientId } from '../lib/device';
import { nearestSite } from '../lib/geofence';
import type { WorkSite } from '../api/types';
import { ringNow } from './native';
import { outbox, readContext, writeContext, type AlarmContext } from './store';

export const WORK_SITE_TASK = 'rv-team-work-site';
/** One alarm per walk out: exits within this window are the same exit. */
export const EXIT_DEBOUNCE_MS = 10 * 60_000;
/** A rough last fix is fine for "am I inside ANOTHER site?" (several sites overlap). */
const LAST_FIX_MAX_AGE_MS = 2 * 60_000;

/**
 * Should this exit ring? Pure, unit-tested.
 * `insideOther` = a fresh fix shows the phone inside some other site circle.
 */
export function exitShouldRing(ctx: AlarmContext | null, now: number, insideOther: boolean): boolean {
  if (!ctx || !ctx.leftAreaOn || ctx.state !== 'in') return false;
  if (insideOther) return false;
  return !(ctx.lastExitAt && now - ctx.lastExitAt < EXIT_DEBOUNCE_MS);
}

async function insideAnySite(sites: WorkSite[]): Promise<boolean> {
  try {
    const fix = await Location.getLastKnownPositionAsync({ maxAge: LAST_FIX_MAX_AGE_MS, requiredAccuracy: 100 });
    if (!fix) return false;
    const best = nearestSite({ lat: fix.coords.latitude, lng: fix.coords.longitude }, sites);
    return !!best && best.distanceM <= best.site.radiusM;
  } catch {
    return false;
  }
}

export async function onWorkSiteExit(now = Date.now()): Promise<boolean> {
  const ctx = await readContext();
  const inside = ctx && ctx.sites.length > 1 ? await insideAnySite(ctx.sites) : false;
  if (!exitShouldRing(ctx, now, inside) || !ctx) return false;
  await writeContext({ ...ctx, lastExitAt: now });
  const clientId = newClientId();
  // Saved first (time only): the team head hears about it even if nobody answers.
  await outbox.save(ctx.employeeId, { clientId, kind: 'left_area', choice: null, eventAt: new Date(now).toISOString() });
  await ringNow('left_area', 'You left the work site', 'Start a break, clock out, or tell us why you are outside.', { cid: clientId });
  return true;
}

if (Platform.OS !== 'web') {
  try {
    TaskManager.defineTask<{ eventType: Location.GeofencingEventType }>(WORK_SITE_TASK, async ({ data, error }) => {
      if (error || !data) return;
      if (data.eventType === Location.GeofencingEventType.Exit) await onWorkSiteExit();
    });
  } catch {
    // No task manager in this binary (Expo Go): the leave-site alarm is simply off.
  }
}

export type WatchResult = 'watching' | 'off' | 'no_permission' | 'unsupported';

/**
 * Start or stop watching to match the status. Called whenever the status
 * changes (clock in → start; break / clock out → stop). Never throws.
 */
export async function syncWorkSiteWatch(ctx: AlarmContext | null, anywhereAllowed: boolean): Promise<WatchResult> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    await writeContext(ctx);
    const want = !!ctx && ctx.leftAreaOn && ctx.state === 'in' && ctx.sites.length > 0 && !anywhereAllowed;
    const running = await Location.hasStartedGeofencingAsync(WORK_SITE_TASK).catch(() => false);
    if (!want) {
      if (running) await Location.stopGeofencingAsync(WORK_SITE_TASK);
      return 'off';
    }
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') {
      if (running) await Location.stopGeofencingAsync(WORK_SITE_TASK);
      return 'no_permission';
    }
    await Location.startGeofencingAsync(
      WORK_SITE_TASK,
      ctx.sites.map((s) => ({ identifier: s.id, latitude: s.lat, longitude: s.lng, radius: Math.max(50, s.radiusM), notifyOnEnter: false, notifyOnExit: true })),
    );
    return 'watching';
  } catch {
    return 'unsupported';
  }
}

/** Ask for "Allow all the time" (foreground first, as Android requires). */
export async function askAlwaysLocation(): Promise<'granted' | 'denied'> {
  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') return 'denied';
    const bg = await Location.requestBackgroundPermissionsAsync();
    return bg.status === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function hasAlwaysLocation(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    return (await Location.getBackgroundPermissionsAsync()).status === 'granted';
  } catch {
    return false;
  }
}
