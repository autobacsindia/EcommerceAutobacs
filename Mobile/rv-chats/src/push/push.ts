/**
 * Phone notifications for new chat messages (expo-notifications + Expo push).
 * Everything here fails soft: no permission, an emulator, no EAS project id or
 * no network just means no notifications — chat works the same.
 *
 *   registerForPush()  after sign-in and on every launch: asks once, gets this
 *                      install's Expo token, PUT /chat/push-token
 *   unregisterPush()   before sign-out: DELETE /chat/push-token, so the next
 *                      person on a shared phone does not see your chats
 *   usePushTaps()      a tap opens that chat at that message (routes.ts allow-list)
 *   usePushTokenRefresh()  the OS rotated the token: register the new one
 *   setAppBadge(n)     the unread count on the app icon (kept by the chats list)
 *   clearChatNotifications(id)  opening a chat clears its notifications
 *
 * Which messages notify is the server's call, using each person's own
 * "All / @mentions only / Off" setting per chat — the same one the web uses.
 */
import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type { NotificationResponse } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { api, API_URL } from '../api';
import { hasNativeModule, IS_EXPO_GO } from '../lib/nativeModule';
import { getOpenView } from '../state/keys';
import { isPushOnScreen } from '../lib/openView';
import { newMessageCue } from '../settings/sounds';
import { isCallPush, pushChannel, pushTarget, shouldDropOld } from './routes';
import { createTokenGate } from './tokenGate';
import { hasNativeCalls, setNativeCallServer } from '../calls/nativeCalls';
import { actionOf, ANSWER_ACTION, CALL_CATEGORY, DECLINE_ACTION, pendingCallAction } from './callAction';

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
/** The ringing call channel (Back-end chatPhonePush ANDROID_CALL_CHANNEL). */
export const CALL_RING_CHANNEL = 'call_ring';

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
      // Quiet only for exactly what is on screen: a chat with a thread open still alerts.
      const reading = isPushOnScreen(getOpenView(), data);
      // The app plays its own ding at the Settings volume (the phone's notification
      // sound would ignore it), and stays quiet if sounds are off in Settings.
      if (!reading) newMessageCue();
      return { shouldShowBanner: !reading, shouldShowList: !reading, shouldPlaySound: false, shouldSetBadge: false };
    },
  });
}

function projectId(): string | undefined {
  return (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
}

export type PushResult = 'registered' | 'unsupported' | 'denied' | 'failed';

/** The device token last seen — see ./tokenGate.ts for why the listener needs it. */
const deviceTokens = createTokenGate();

/**
 * `rotated` is the device token the OS just handed the token listener. Passing
 * it on means the token is NOT read again, so no further token event fires.
 */
export async function registerForPush(rotated?: import('expo-notifications').DevicePushToken): Promise<PushResult> {
  // First, so a push token that cannot be read just now (no signal) does not cost
  // this phone its full-screen calls.
  setNativeCallServer(API_URL);
  const Notifications = notifications();
  if (!Notifications || !Device.isDevice) return 'unsupported';
  try {
    if (Platform.OS === 'android') {
      // The channel the server's messages use (channelId 'chat').
      await Notifications.setNotificationChannelAsync('chat', {
        name: 'Chat messages',
        description: 'New messages in your chats',
        importance: Notifications.AndroidImportance.HIGH,
        showBadge: true,
      });
      // "Priya mentioned you" / "replied to you" (the server's androidChannel 'mentions'):
      // its own channel, so someone can silence general chatter and still hear these.
      await Notifications.setNotificationChannelAsync('mentions', {
        name: 'Mentions and replies',
        description: 'When someone @mentions you or replies to your message',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 150, 250],
        showBadge: true,
      });
      // "Someone is calling you" (the server's androidChannel 'call_ring'): top
      // priority, so it drops down over other apps and shows on the lock screen,
      // and it RINGS — ring.wav is a 30-second ringtone, as long as the server's ring.
      // A new id on purpose: Android never changes a channel's sound once created,
      // so phones that already have the old one-beep 'calls' channel would never ring.
      await Notifications.setNotificationChannelAsync(CALL_RING_CHANNEL, {
        name: 'Incoming calls',
        description: 'Rings when a colleague calls you on RV Chat',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'ring.wav',
        vibrationPattern: [0, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
      // The old 'calls' channel stays: a server that has not switched yet still sends to it.
    }
    // Answer / Decline right on the call notification. Both open the app: answering
    // needs the microphone and the call screen, and a closed app cannot run code
    // without coming forward.
    await Notifications.setNotificationCategoryAsync(CALL_CATEGORY, [
      { identifier: ANSWER_ACTION, buttonTitle: 'Answer', options: { opensAppToForeground: true } },
      { identifier: DECLINE_ACTION, buttonTitle: 'Decline', options: { opensAppToForeground: true, isDestructive: true } },
    ]).catch(() => {});
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';
    const id = projectId();
    if (!id) return 'failed'; // no EAS project yet (see app.config.js)
    const device = rotated ?? (await Notifications.getDevicePushTokenAsync());
    // Reading the token fires the token event: remember it first so the listener ignores that echo.
    deviceTokens.note(device.data);
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id, devicePushToken: device });
    await api.registerPush(token, Platform.OS === 'ios' ? 'ios' : 'android', hasNativeCalls);
    // The token changed (reinstall, OS rotation): drop the old one at once, or
    // this phone would buzz twice per message until Expo reports it gone.
    const old = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
    if (shouldDropOld(old, token)) await api.unregisterPush(old!).catch(() => {});
    await SecureStore.setItemAsync(TOKEN_KEY, token).catch(() => {});
    return 'registered';
  } catch {
    return 'failed';
  }
}

export async function unregisterPush(): Promise<void> {
  if (Platform.OS === 'web') return;
  setNativeCallServer(null);
  // A shared phone: the next person must not see your chats in the shade or your count on the icon.
  const Notifications = notifications();
  if (Notifications) {
    await Notifications.dismissAllNotificationsAsync().catch(() => {});
    await Notifications.setBadgeCountAsync(0).catch(() => {});
    // The next account's first count must reach the icon even if it equals the old one.
    lastBadge = 0;
  }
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
      if (!r) return;
      const data = r.notification.request.content.data;
      if (isCallPush(data)) {
        // Stop the ringtone: the app takes over (its own ring, or the answered call).
        void Notifications.dismissNotificationAsync(r.notification.request.identifier).catch(() => {});
        pendingCallAction.set((data as { callId?: unknown }).callId, actionOf(r.actionIdentifier));
      }
      const to = pushTarget(data);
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


/** The OS rotated this phone's push token while the app runs: register the new one. */
export function usePushTokenRefresh(enabled: boolean): void {
  useEffect(() => {
    const Notifications = notifications();
    if (!enabled || !Notifications) return undefined;
    // The listener hands over the raw FCM/APNs token; registerForPush turns it into
    // the Expo token the server stores (and drops the old one).
    // Only for a token that really changed: the event also fires on every read of the
    // same token, and registering reads it — unguarded, that never stops (./tokenGate.ts).
    const sub = Notifications.addPushTokenListener((t) => {
      if (deviceTokens.changed(t?.data)) void registerForPush(t);
    });
    return () => sub.remove();
  }, [enabled]);
}

let lastBadge = -1;
/** The number on the app icon: unread across chats (the same total as the Chats tab). */
export function setAppBadge(count: number): void {
  const Notifications = notifications();
  const n = Math.max(0, Math.floor(count));
  if (!Notifications || n === lastBadge) return;
  lastBadge = n;
  void Notifications.setBadgeCountAsync(n).catch(() => {});
}

/** The app is showing the call itself now: take the ringing notification down (it would ring on top). */
export async function clearCallNotifications(): Promise<void> {
  const Notifications = notifications();
  if (!Notifications) return;
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      shown.filter((n) => isCallPush(n.request.content.data)).map((n) => Notifications.dismissNotificationAsync(n.request.identifier)),
    );
  } catch {
    // Best effort: the ringtone ends with the ring anyway.
  }
}

/** Opening a chat: its notifications leave the shade (calls stay — the call screen owns them). */
export async function clearChatNotifications(channelId: string): Promise<void> {
  const Notifications = notifications();
  if (!Notifications) return;
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      shown
        .filter((n) => pushChannel(n.request.content.data) === channelId)
        .map((n) => Notifications.dismissNotificationAsync(n.request.identifier)),
    );
  } catch {
    // Best effort: the shade just keeps them.
  }
}

export type PushPermission = 'granted' | 'denied' | 'undetermined' | 'unsupported';
/** Whether this phone lets RV Chat show notifications (the Me tab warns when it does not). */
export async function pushPermission(): Promise<PushPermission> {
  const Notifications = notifications();
  if (!Notifications || !Device.isDevice) return 'unsupported';
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'unsupported';
  }
}

/** The kinds of notification, each its own Android channel the person can switch off in the phone. */
export const NOTIFICATION_TYPES = [
  { channel: 'chat', label: 'Messages', hint: 'New messages in your chats' },
  { channel: 'mentions', label: 'Mentions and replies', hint: 'When someone @mentions you or replies to you' },
  { channel: CALL_RING_CHANNEL, label: 'Incoming calls', hint: 'Rings when a colleague calls you' },
] as const;

export type ChannelState = 'on' | 'off' | 'unknown';

/**
 * On or off for each type (Android). An app cannot switch a channel back on
 * itself — Android keeps that choice with the person — so Settings shows the
 * state and opens the phone's page for it.
 */
export async function notificationChannelStates(): Promise<Record<string, ChannelState>> {
  const out: Record<string, ChannelState> = {};
  const Notifications = notifications();
  for (const t of NOTIFICATION_TYPES) out[t.channel] = 'unknown';
  if (!Notifications || Platform.OS !== 'android') return out;
  await Promise.all(
    NOTIFICATION_TYPES.map(async (t) => {
      try {
        const c = await Notifications.getNotificationChannelAsync(t.channel);
        if (c) out[t.channel] = c.importance === Notifications.AndroidImportance.NONE ? 'off' : 'on';
      } catch {
        // stays unknown
      }
    }),
  );
  return out;
}

/** Opens the phone's settings page for one notification type (falls back to the app's page). */
export async function openNotificationSettings(channel?: string): Promise<void> {
  if (Platform.OS === 'android' && channel) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const IntentLauncher = require('expo-intent-launcher') as typeof import('expo-intent-launcher');
      const pkg = Constants.expoConfig?.android?.package ?? 'in.autobacs.rvchats';
      await IntentLauncher.startActivityAsync('android.settings.CHANNEL_NOTIFICATION_SETTINGS', {
        extra: { 'android.provider.extra.APP_PACKAGE': pkg, 'android.provider.extra.CHANNEL_ID': channel },
      });
      return;
    } catch {
      // fall through to the app's settings page
    }
  }
  await Linking.openSettings().catch(() => {});
}

/**
 * "Remind me" on a message: a notification from this phone at the chosen time.
 * It carries the same data as a server push, so tapping it opens that exact
 * message (push/routes pushTarget). Returns false where notifications are
 * unavailable (web preview, Expo Go) or not allowed.
 */
export async function remindAbout(m: { id: string; channelId: string; text: string }, at: Date, from: string): Promise<boolean> {
  const Notifications = notifications();
  if (!Notifications) return false;
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return false;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `Reminder: ${from}`,
        body: m.text ? m.text.slice(0, 180) : 'A message you asked to be reminded about',
        data: { type: 'chat', channelId: m.channelId, messageId: m.id, reminder: true },
        ...(Platform.OS === 'android' ? {} : { sound: 'default' }),
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, ...(Platform.OS === 'android' ? { channelId: 'mentions' } : {}) },
    });
    return true;
  } catch {
    return false;
  }
}

/** This phone's registered push token (null before notifications were allowed / registered). */
export async function myPushToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  return SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
}
