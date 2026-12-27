/**
 * Phone notifications (expo-notifications + Expo push). Everything here fails
 * soft: no permission, an emulator, no FCM setup or no network just means no
 * notifications — the app works the same.
 *
 *   registerForPush()   after sign-in and on every launch: asks once, gets this
 *                       install's Expo token, PUT /hr/me/push-token
 *   unregisterPush()    before sign-out: DELETE /hr/me/push-token, so the next
 *                       person on a shared phone does not get your payslip push
 *   usePushTaps()       a tap opens the matching screen (routes.ts allow-list)
 *                       and reports the notification id so it can be marked read
 *   onPushReceived()    a push arrived while the app is open (refresh the bell)
 *   setAppBadge(n)      the app-icon badge = unread in the in-app list
 *   usePushStatus()     what the last registration got, for the Me screen
 *
 * Real delivery needs Firebase (Android) / APNs (iOS) credentials in the EAS
 * build — see app.config.js GOOGLE_SERVICES_JSON. Without them the token call
 * fails, registerForPush() returns 'failed', and the in-app list still shows
 * every notification (the server stores each one whether or not it was sent).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type { NotificationResponse } from 'expo-notifications';
import { router } from 'expo-router';
import { api } from '../api';
import { getDeviceId } from '../lib/device';
import { hasNativeModule, IS_EXPO_GO } from '../lib/nativeModule';
import { pushNotificationId, pushTarget } from './routes';
import { settingsStore } from '../settings';
import { alarmShowing } from '../alarms/showing';
import { popupAllowed } from '../settings/model';

type NotificationsModule = typeof import('expo-notifications');
let loaded: NotificationsModule | null | undefined;

/**
 * expo-notifications, or null where it cannot work. Loaded lazily because its
 * index imports expo-application at module scope: in a binary without that
 * native module (Expo Go) a static import crashes every screen at start-up.
 * Expo Go also cannot receive this app's remote pushes, so it is skipped there.
 */
export function notifications(): NotificationsModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (Platform.OS === 'web' || IS_EXPO_GO || !hasNativeModule('ExpoApplication')) return loaded;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('expo-notifications') as NotificationsModule;
  } catch {
    loaded = null;
  }
  return loaded;
}

let handlerSet = false;

/**
 * Show notifications while the app is open too (banner + list, no badge
 * count). Settings decide the sound and which groups pop up; a group switched
 * off still lands in the bell list. Alarms always pop up.
 */
export function setForegroundHandler(): void {
  const Notifications = notifications();
  if (handlerSet || !Notifications) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const s = await settingsStore.load();
      const data = n.request.content.data;
      const show = popupAllowed(s, data);
      return { shouldShowBanner: show, shouldShowList: true, shouldPlaySound: show && s.sound, shouldSetBadge: false };
    },
  });
}

function projectId(): string | undefined {
  return (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
}

export type PushResult = 'registered' | 'unsupported' | 'denied' | 'failed';

// The last registration outcome, for the Me screen. null = not tried yet.
let status: PushResult | null = null;
const listeners = new Set<() => void>();
function setStatus(r: PushResult): PushResult {
  status = r;
  listeners.forEach((l) => l());
  return r;
}
export function usePushStatus(): PushResult | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
    () => status,
  );
}

export async function registerForPush(): Promise<PushResult> {
  return setStatus(await register());
}

async function register(): Promise<PushResult> {
  const Notifications = notifications();
  if (!Notifications || !Device.isDevice) return 'unsupported';
  try {
    if (Platform.OS === 'android') {
      // The channel the server's messages use (channelId 'default').
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Leave, overtime and pay',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';
    const id = projectId();
    if (!id) return 'failed';
    // Throws on an Android build without Firebase config (no google-services.json).
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await api.registerPush({ deviceId: await getDeviceId(), token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    return 'registered';
  } catch {
    return 'failed';
  }
}

/**
 * Back from the phone's Settings with notifications now allowed: finish the
 * registration. Never asks again by itself.
 */
export async function retryPushIfAllowed(): Promise<void> {
  if (status !== 'denied' && status !== 'failed') return;
  try {
    if ((await notifications()?.getPermissionsAsync())?.status === 'granted') await registerForPush();
  } catch {
    // Still off; the Me screen keeps saying so.
  }
}

export async function unregisterPush(): Promise<void> {
  if (Platform.OS === 'web') return;
  // The next person on a shared phone must not see your unread count.
  setAppBadge(0);
  try {
    await api.unregisterPush(await getDeviceId());
  } catch {
    // Offline sign-out: the server drops the token when it moves to the next
    // person or Expo reports the device gone.
  }
}

/** App-icon badge (iOS, and Android launchers that support it). Never throws. */
export function setAppBadge(n: number): void {
  const Notifications = notifications();
  if (!Notifications) return;
  Notifications.setBadgeCountAsync(Math.max(0, Math.floor(n))).catch(() => {});
}

/** Calls `fn` when a push arrives while the app is open. Returns an unsubscribe. */
export function onPushReceived(fn: () => void): () => void {
  const Notifications = notifications();
  if (!Notifications) return () => {};
  const sub = Notifications.addNotificationReceivedListener(() => fn());
  return () => sub.remove();
}

/**
 * Opens the right screen when a notification is tapped (also a cold start from
 * one). `onOpened` gets the notification id so the caller can mark it read.
 */
export function usePushTaps(enabled: boolean, onOpened?: (id: string) => void): void {
  const opened = useRef(onOpened);
  useEffect(() => {
    opened.current = onOpened;
  });
  useEffect(() => {
    const Notifications = notifications();
    if (!enabled || !Notifications) return;
    const open = (r: NotificationResponse | null) => {
      if (!r) return;
      const data = r.notification.request.content.data;
      const id = pushNotificationId(data);
      if (id) opened.current?.(id);
      const to = pushTarget(data);
      if (to && !alarmShowing(to)) router.push(to);
    };
    let seen = '';
    // A tap that launched the app before this screen mounted.
    Notifications.getLastNotificationResponseAsync()
      .then((r) => {
        if (r && r.notification.request.identifier !== seen) {
          seen = r.notification.request.identifier;
          open(r);
          void Notifications.clearLastNotificationResponseAsync?.();
        }
      })
      .catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      seen = r.notification.request.identifier;
      open(r);
    });
    return () => sub.remove();
  }, [enabled]);
}
