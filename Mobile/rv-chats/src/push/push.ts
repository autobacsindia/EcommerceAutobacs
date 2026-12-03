/**
 * Phone notifications for new chat messages (expo-notifications + Expo push).
 * Everything here fails soft: no permission, an emulator, no EAS project id or
 * no network just means no notifications — chat works the same.
 *
 *   registerForPush()  after sign-in and on every launch: asks once, gets this
 *                      install's Expo token, PUT /chat/push-token
 *   unregisterPush()   before sign-out: DELETE /chat/push-token, so the next
 *                      person on a shared phone does not see your chats
 *   usePushTaps()      a tap opens that chat (routes.ts allow-list)
 *
 * Which messages notify is the server's call, using each person's own
 * "All / @mentions only / Off" setting per chat — the same one the web uses.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type { NotificationResponse } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { api } from '../api';
import { hasNativeModule, IS_EXPO_GO } from '../lib/nativeModule';
import { getOpenChannel } from '../state/keys';
import { isCallPush, pushTarget } from './routes';

type NotificationsModule = typeof import('expo-notifications');
let loaded: NotificationsModule | null | undefined;

/**
 * expo-notifications, or null where it cannot work. Loaded lazily because its
 * index imports expo-application at module scope: in a binary without that
 * native module (Expo Go on some phones) a static import crashes every screen
 * at start-up. Expo Go also cannot receive this app's remote pushes, so it is
 * skipped there.
 */
function notifications(): NotificationsModule | null {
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

const TOKEN_KEY = 'rv-chats.pushToken';
let handlerSet = false;

/**
 * While the app is open: show the banner unless that chat is already on screen
 * (WhatsApp does the same — you are reading it).
 */
export function setForegroundHandler(): void {
  const Notifications = notifications();
  if (handlerSet || !Notifications) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const data = n.request.content.data;
      // A call while the app is open: the call screen is already ringing.
      if (isCallPush(data)) return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
      const to = pushTarget(data);
      const reading = !!to && to.pathname === '/chat/[id]' && to.params.id === getOpenChannel();
      return { shouldShowBanner: !reading, shouldShowList: !reading, shouldPlaySound: !reading, shouldSetBadge: false };
    },
  });
}

function projectId(): string | undefined {
  return (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
}

export type PushResult = 'registered' | 'unsupported' | 'denied' | 'failed';

export async function registerForPush(): Promise<PushResult> {
  const Notifications = notifications();
  if (!Notifications || !Device.isDevice) return 'unsupported';
  try {
    if (Platform.OS === 'android') {
      // The channel the server's messages use (channelId 'chat').
      await Notifications.setNotificationChannelAsync('chat', { name: 'Chat messages', importance: Notifications.AndroidImportance.HIGH });
      // "Someone is calling you" (the server's androidChannel 'calls'): top priority,
      // so it drops down over other apps and shows on the lock screen.
      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Calls',
        description: 'When a colleague calls you on RV Chats',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 800, 1200, 800],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';
    const id = projectId();
    if (!id) return 'failed'; // no EAS project yet (see app.config.js)
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await api.registerPush(token, Platform.OS === 'ios' ? 'ios' : 'android');
    await SecureStore.setItemAsync(TOKEN_KEY, token).catch(() => {});
    return 'registered';
  } catch {
    return 'failed';
  }
}

export async function unregisterPush(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (token) await api.unregisterPush(token);
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    // Offline sign-out: the token moves to the next person who signs in here,
    // or Expo reports the device gone, or the daily clean-up drops it.
  }
}

/** Opens the right chat when a notification is tapped (also a cold start from one). */
export function usePushTaps(enabled: boolean): void {
  useEffect(() => {
    const Notifications = notifications();
    if (!enabled || !Notifications) return undefined;
    const open = (r: NotificationResponse | null) => {
      const to = r ? pushTarget(r.notification.request.content.data) : null;
      if (to) router.push(to);
    };
    let seen = '';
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
