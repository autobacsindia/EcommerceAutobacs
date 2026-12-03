/**
 * Phone notifications for the signed-in person. Mounted once, inside the
 * signed-in app (app/_layout.tsx):
 *
 *   - creates the Android channels, then asks for permission ONCE (a "no" is
 *     respected; Settings → Notifications explains how to turn it on);
 *   - registers this phone's Expo token with the server on every launch, and
 *     again whenever Expo rotates it (token refresh);
 *   - a notification arriving while the app is open shows as a banner and
 *     refreshes the notification centre and the badge;
 *   - tapping one (app open, in the background, or killed) marks its line read
 *     and opens the exact task / job / order / list (src/push/routes.ts).
 *
 * Duplicates are prevented on the server (one line + one push per event key)
 * and on the phone (each push carries a collapse id; a tap is handled once).
 * Sign-out removes the token from the server (unregisterPush below).
 * Web previews have no push: everything here is a no-op there.
 */
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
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
import { savedToken } from './token';

const native = Platform.OS === 'ios' || Platform.OS === 'android';

if (native) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true,
    }),
  });
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Ask (once) and register. Returns the token, or null when push is off/unavailable. */
export async function registerForPush({ ask }: { ask: boolean }): Promise<string | null> {
  if (!native || IS_MOCK || !Device.isDevice) return null;
  await ensureChannels();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return null;
  const id = projectId();
  if (!id) return null; // no EAS project in this build: push cannot work, nothing to register
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  await sendToken(token);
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
  await Notifications.setBadgeCountAsync(0).catch(() => false);
}

/** The phone's own permission state, for the settings screen. */
export async function pushPermission(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  if (!native || IS_MOCK) return 'unsupported';
  const { status } = await Notifications.getPermissionsAsync();
  return status as 'granted' | 'denied' | 'undetermined';
}

export function usePush(): void {
  const qc = useQueryClient();
  const access = useAccess();
  const accessRef = useRef(access);
  useEffect(() => { accessRef.current = access; }, [access]);
  const handled = useRef(new Set<string>());

  useEffect(() => {
    if (!native || IS_MOCK) return undefined;
    let alive = true;
    registerForPush({ ask: true }).catch(() => undefined);

    const refresh = () => {
      void qc.invalidateQueries({ queryKey: NOTICES_KEY });
    };
    const open = (res: Notifications.NotificationResponse) => {
      const key = res.notification.request.identifier;
      if (handled.current.has(key)) return;
      handled.current.add(key);
      const data = (res.notification.request.content.data ?? {}) as { id?: string; path?: string };
      if (typeof data.id === 'string') notifyApi.setRead(data.id, true).then(refresh, () => undefined);
      router.push(routeFor(data.path, accessRef.current) as never);
    };

    const received = Notifications.addNotificationReceivedListener(refresh);
    const tapped = Notifications.addNotificationResponseReceivedListener(open);
    const rotated = Notifications.addPushTokenListener(() => {
      // Expo's token is derived from the device token: ask Expo again and re-register.
      registerForPush({ ask: false }).catch(() => undefined);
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
    };
  }, [qc]);
}

/** Keep the app icon's badge equal to the server's unread count. */
export function syncBadge(unread: number | undefined): void {
  if (!native || IS_MOCK || unread === undefined) return;
  Notifications.setBadgeCountAsync(unread).catch(() => false);
}

export { UNREAD_KEY };
