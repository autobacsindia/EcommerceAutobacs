/**
 * Phone notifications for the signed-in person. Mounted once, inside the
 * signed-in app (app/_layout.tsx):
 *
 *   - creates the Android channels, then asks for permission ONCE (a "no" is
 *     respected; Settings → Notifications explains how to turn it on);
 *   - registers this phone's Expo token with the server on every launch, and
 *     again whenever Expo rotates it (token refresh);
 *   - a notification arriving while the app is open shows as a banner and
 *     refreshes the badge and every open screen's data (lib/freshness.ts);
 *   - tapping one (app open, in the background, or killed) marks its line read
 *     and opens the exact task / job / order / list (src/push/routes.ts).
 *
 * Duplicates are prevented on the server (one line + one push per event key)
 * and on the phone (each push carries a collapse id; a tap is handled once).
 * Sign-out removes the token from the server (unregisterPush below).
 * Web previews have no push: everything here is a no-op there.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { notifyApi, IS_MOCK } from '../api';
import { useAccess } from '../auth/session';
import { ensureChannels } from './channels';
import { NOTICES_KEY, UNREAD_KEY } from './keys';
import { routeFor } from './routes';
import { refreshScreenData } from '../lib/freshness';
import { classifyTokenError, pushStatus, type PushStatus } from './status';
import { createTapHandler } from './tap';
import { savedToken } from './token';
import { createTokenGate } from './tokenGate';
import { getPrefs } from '../settings/store';

export type { PushStatus };

const native = Platform.OS === 'ios' || Platform.OS === 'android';

if (native) {
  Notifications.setNotificationHandler({
    // An alert that arrives while the app is open: Settings → Sounds decides whether it rings.
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: getPrefs().sound, shouldSetBadge: true,
    }),
  });
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/**
 * Ask (once) and register. Returns the token, or null when push is off or
 * unavailable. Never throws: every outcome lands in pushStatus, so a build
 * without Firebase (or offline at launch) degrades to "the notification
 * centre still works" instead of an error.
 */
/** The device token last seen — see ./tokenGate.ts for why the listener needs it. */
const deviceTokens = createTokenGate();

/**
 * `rotated` is the device token the OS just handed the token listener. Passing
 * it on means the token is NOT read again, so no further token event fires.
 */
export async function registerForPush({ ask, rotated }: { ask: boolean; rotated?: Notifications.DevicePushToken }): Promise<string | null> {
  if (!native || IS_MOCK || !Device.isDevice) { pushStatus.set('unsupported'); return null; }
  try {
    await ensureChannels();
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') { pushStatus.set('off'); return null; }
  } catch {
    pushStatus.set('unsupported');
    return null;
  }
  const id = projectId();
  if (!id) { pushStatus.set('no-service'); return null; } // no EAS project in this build
  let token: string;
  try {
    const device = rotated ?? (await Notifications.getDevicePushTokenAsync());
    // Reading the token fires the token event: remember it first so the listener ignores that echo.
    deviceTokens.note(device.data);
    token = (await Notifications.getExpoPushTokenAsync({ projectId: id, devicePushToken: device })).data;
  } catch (err) {
    pushStatus.set(classifyTokenError(err));
    return null;
  }
  try {
    await sendToken(token);
    pushStatus.set('ready');
  } catch {
    pushStatus.set('offline'); // retried when the app next comes to the front
  }
  return token;
}

async function sendToken(token: string): Promise<void> {
  const before = await savedToken.get();
  await notifyApi.registerToken(token, Platform.OS === 'ios' ? 'ios' : 'android');
  await savedToken.set(token);
  // A rotated token: the old one is useless — drop it so the server never sends to it.
  if (before && before !== token) await notifyApi.unregisterToken(before).catch(() => {});
}

/** Sign-out: forget this phone on the server (while the login still works) and clear the badge. */
export async function unregisterPush(): Promise<void> {
  if (!native || IS_MOCK) return;
  const token = await savedToken.get();
  if (token) await notifyApi.unregisterToken(token).catch(() => {});
  await savedToken.set(null);
  pushStatus.set('unknown');
  await Notifications.setBadgeCountAsync(0).catch(() => false);
}

/** This phone's push state (status.ts), re-rendering when it changes. */
export function usePushStatus() {
  return useSyncExternalStore(pushStatus.subscribe, pushStatus.get, pushStatus.get);
}

/** The phone's own permission state, for the settings screen. */
export async function pushPermission(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  if (!native || IS_MOCK) return 'unsupported';
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status as 'granted' | 'denied' | 'undetermined';
  } catch {
    return 'unsupported';
  }
}

export function usePush(): void {
  const qc = useQueryClient();
  const access = useAccess();
  const accessRef = useRef(access);
  useEffect(() => { accessRef.current = access; }, [access]);

  useEffect(() => {
    if (!native || IS_MOCK) { pushStatus.set('unsupported'); return undefined; }
    let alive = true;
    void registerForPush({ ask: true });

    const refresh = () => {
      void qc.invalidateQueries({ queryKey: NOTICES_KEY });
    };
    // A push means something changed on the server: every open screen catches up (new task, approval, status).
    const arrived = () => { void refreshScreenData(qc); };
    const onTap = createTapHandler({
      markRead: (id) => notifyApi.setRead(id, true),
      routeOf: (path) => routeFor(path, accessRef.current),
      navigate: (to) => router.push(to as never),
      refresh: arrived,
    });
    const open = (res: Notifications.NotificationResponse) => {
      onTap({ identifier: res.notification.request.identifier, data: res.notification.request.content.data as never });
      // Handled: forget it, so the next launch does not reopen this old notification.
      Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };

    const received = Notifications.addNotificationReceivedListener(arrived);
    const tapped = Notifications.addNotificationResponseReceivedListener(open);
    const rotated = Notifications.addPushTokenListener((t) => {
      // Only for a token that really changed: the event also fires on every read of the
      // same token, and registering reads it — unguarded, that never stops (./tokenGate.ts).
      // Expo's token is derived from the device token: ask Expo again and re-register.
      if (deviceTokens.changed(t?.data)) void registerForPush({ ask: false, rotated: t });
    });
    // Back to the front: a registration that failed offline gets another go,
    // and the badge / lists catch up with anything that arrived meanwhile.
    const foreground = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refresh();
      if (pushStatus.get() === 'offline' || pushStatus.get() === 'off') void registerForPush({ ask: false });
    });
    // Opened by tapping a notification while the app was not running.
    Notifications.getLastNotificationResponseAsync().then((res) => {
      if (alive && res) open(res);
    }, () => undefined);

    return () => {
      alive = false;
      received.remove();
      tapped.remove();
      rotated.remove();
      foreground.remove();
    };
  }, [qc]);
}

/** Keep the app icon's badge equal to the server's unread count. */
export function syncBadge(unread: number | undefined): void {
  if (!native || IS_MOCK || unread === undefined) return;
  Notifications.setBadgeCountAsync(unread).catch(() => false);
}

export { UNREAD_KEY };
