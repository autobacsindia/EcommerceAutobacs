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
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
// Imported from its own module: the package index re-exports it via `export *`,
// which the lint import plugin cannot follow.
import { AndroidImportance } from 'expo-notifications/build/NotificationChannelManager.types';
import { router } from 'expo-router';
import { api } from '../api';
import { getOpenChannel } from '../state/keys';
import { pushTarget } from './routes';

const TOKEN_KEY = 'rv-chats.pushToken';
let handlerSet = false;

/**
 * While the app is open: show the banner unless that chat is already on screen
 * (WhatsApp does the same — you are reading it).
 */
export function setForegroundHandler(): void {
  if (handlerSet || Platform.OS === 'web') return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const to = pushTarget(n.request.content.data);
      const reading = !!to && to.params.id === getOpenChannel();
      return { shouldShowBanner: !reading, shouldShowList: !reading, shouldPlaySound: !reading, shouldSetBadge: false };
    },
  });
}

function projectId(): string | undefined {
  return (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
}

export type PushResult = 'registered' | 'unsupported' | 'denied' | 'failed';

export async function registerForPush(): Promise<PushResult> {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unsupported';
  try {
    if (Platform.OS === 'android') {
      // The channel the server's messages use (channelId 'chat').
      await Notifications.setNotificationChannelAsync('chat', { name: 'Chat messages', importance: AndroidImportance.HIGH });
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
    if (!enabled || Platform.OS === 'web') return undefined;
    const open = (r: Notifications.NotificationResponse | null) => {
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
