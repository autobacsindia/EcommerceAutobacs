/**
 * Phone notifications (expo-notifications + Expo push → FCM on Android, APNs on
 * iOS). Everything here FAILS SOFT: no permission, a simulator, Expo Go, no
 * Firebase/EAS project configured yet, or no network just means no pushes — the
 * Updates tab and its badge work the same, from the server's feed.
 *
 *   registerForPush()   on every launch while signed in: asks once, gets this
 *                       install's Expo token, PUT /partner/me/push-token
 *   unregisterPush()    before sign-out: DELETE /partner/me/push-token, so the
 *                       next supplier on a shared phone never sees your updates
 *   usePush()           a tap opens the matching screen (routes.ts allow-list);
 *                       a push that arrives while open refreshes the Updates feed
 *   setAppBadge()       the number on the app icon = unread in the Updates tab
 *
 * Settings (src/settings): "Notifications off" removes this phone from the
 * server's list; a kind turned off is sent as `muted` so the server skips it
 * for this phone; while the app is open, our own chime plays at the app's
 * volume instead of the phone's notification sound.
 *
 * Config, none of it committed: `extra.eas.projectId` (EAS_PROJECT_ID) and the
 * Android `googleServicesFile` (GOOGLE_SERVICES_FILE) come from app.config.js.
 */
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { NotificationResponse } from 'expo-notifications';
import { api } from '../api';
import { badgeCount, pushTarget, type PushTarget } from './routes';
import { alertAllowed, mutedKinds, type Settings } from '../settings/settings';
import { playAlert } from '../sound/alertSound';
import { haptic } from '../ui/haptics';

type NotificationsModule = typeof import('expo-notifications');
type DeviceModule = typeof import('expo-device');
let loaded: NotificationsModule | null | undefined;

const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

function hasNative(name: string): boolean {
  try {
    return requireOptionalNativeModule(name) != null;
  } catch {
    return false;
  }
}

/**
 * expo-notifications, or null where it cannot work. Loaded lazily: its index
 * touches native modules at import time, and a binary without them (Expo Go,
 * web) would crash every screen at start-up on a static import. Expo Go also
 * cannot receive this app's remote pushes, so it is skipped there.
 */
function notifications(): NotificationsModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (Platform.OS === 'web' || IS_EXPO_GO || !hasNative('ExpoPushTokenManager')) return loaded;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('expo-notifications') as NotificationsModule;
  } catch {
    loaded = null;
  }
  return loaded;
}

function isRealDevice(): boolean {
  if (!hasNative('ExpoDevice')) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('expo-device') as DeviceModule).isDevice;
  } catch {
    return false;
  }
}

function projectId(): string | undefined {
  return (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
}

let handlerSet = false;

/**
 * While the app is open: show the banner for kinds the supplier wants, with
 * the app's own chime (at the Settings volume) and buzz instead of the phone's
 * notification sound. The icon badge is ours to set (setAppBadge).
 */
export function setForegroundHandler(settings: () => Settings): void {
  const N = notifications();
  if (handlerSet || !N) return;
  handlerSet = true;
  N.setNotificationHandler({
    handleNotification: async (n) => {
      const s = settings();
      const kind = (n.request.content.data as { kind?: unknown } | undefined)?.kind;
      const show = alertAllowed(s, kind);
      if (show) {
        if (s.sound) playAlert(s.volume);
        if (s.vibration) haptic.success();
      }
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
    },
  });
}

export type PushResult = 'registered' | 'off' | 'unsupported' | 'not-configured' | 'denied' | 'failed';

/** This install's token, remembered for sign-out (the server removes by token). */
let lastToken: string | null = null;

/** On every launch and after a Settings change. Notifications off → this phone is removed instead. */
export async function registerForPush(settings: Settings): Promise<PushResult> {
  const N = notifications();
  if (!settings.notifications) {
    await forgetThisPhone(N);
    return 'off';
  }
  if (!N || !isRealDevice()) return 'unsupported';
  const id = projectId();
  // No EAS project / Firebase yet: don't even ask for permission — a prompt
  // that can never deliver anything is worse than none.
  if (!id) return 'not-configured';
  try {
    if (Platform.OS === 'android') {
      // The channel the server's messages use (channelId 'default').
      await N.setNotificationChannelAsync('default', { name: 'Product checks, enquiries and payments', importance: N.AndroidImportance.HIGH });
    }
    let { status } = await N.getPermissionsAsync();
    if (status !== 'granted') status = (await N.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';
    const { data: token } = await N.getExpoPushTokenAsync({ projectId: id });
    lastToken = token;
    const muted = mutedKinds(settings);
    // `muted` only when set, so an older server (which refuses unknown fields) still registers everyone else.
    await api.registerPush({ token, platform: Platform.OS === 'ios' ? 'ios' : 'android', ...(muted.length ? { muted } : {}) });
    return 'registered';
  } catch {
    return 'failed';
  }
}

/**
 * Notifications turned off: take this phone off the server's list. After a
 * restart we no longer hold the token, so ask for it again — only when the
 * phone already gave permission (never prompts).
 */
async function forgetThisPhone(N: NotificationsModule | null): Promise<void> {
  const id = projectId();
  if (!lastToken && N && id && isRealDevice()) {
    try {
      if ((await N.getPermissionsAsync()).status === 'granted') lastToken = (await N.getExpoPushTokenAsync({ projectId: id })).data;
    } catch {
      // Offline: the server drops it when Expo reports it gone or after STALE_DAYS.
    }
  }
  await unregisterPush();
}

const SIGN_OUT_WAIT_MS = 3000;

/** Never throws and never holds sign-out up for more than a few seconds (offline). */
export async function unregisterPush(): Promise<void> {
  const token = lastToken;
  lastToken = null;
  void setAppBadge(0);
  if (!token) return;
  try {
    await Promise.race([api.unregisterPush(token), new Promise((r) => setTimeout(r, SIGN_OUT_WAIT_MS))]);
  } catch {
    // Offline sign-out: the server drops the token when it moves to the next
    // supplier, when Expo reports the phone gone, or after 120 quiet days.
  }
}

/** The number on the app icon (iOS; most Android launchers too). */
export async function setAppBadge(unread: number): Promise<void> {
  const N = notifications();
  if (!N) return;
  try {
    await N.setBadgeCountAsync(badgeCount(unread));
  } catch {
    // Badge permission refused: nothing to show.
  }
}

/**
 * Tap → screen, and "a push arrived while open" → refresh. `open` is only
 * called with an allow-listed target (routes.ts). `enabled` false (signed out,
 * not approved yet) leaves taps on the app's default screen.
 */
export function usePush({ enabled, open, onReceive }: { enabled: boolean; open: (t: PushTarget) => void; onReceive: () => void }): void {
  const openRef = useRef(open);
  const receiveRef = useRef(onReceive);
  useEffect(() => {
    openRef.current = open;
    receiveRef.current = onReceive;
  });
  useEffect(() => {
    const N = notifications();
    if (!enabled || !N) return;
    const handle = (r: NotificationResponse | null) => {
      const to = r ? pushTarget(r.notification.request.content.data) : null;
      if (to) openRef.current(to);
    };
    let seen = '';
    // A tap that launched the app (cold start) before this mounted.
    N.getLastNotificationResponseAsync()
      .then((r) => {
        if (r && r.notification.request.identifier !== seen) {
          seen = r.notification.request.identifier;
          handle(r);
          void N.clearLastNotificationResponseAsync?.();
        }
      })
      .catch(() => {});
    const tap = N.addNotificationResponseReceivedListener((r) => {
      seen = r.notification.request.identifier;
      handle(r);
    });
    const received = N.addNotificationReceivedListener((n) => {
      if (pushTarget(n.request.content.data)) receiveRef.current();
    });
    return () => {
      tap.remove();
      received.remove();
    };
  }, [enabled]);
}
