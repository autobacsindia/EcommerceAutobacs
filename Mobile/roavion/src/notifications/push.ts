/**
 * App notifications (Expo push): asking, registering this phone, sign-out.
 *
 * When we ask (never on first launch):
 *   • right after an order is placed — <PushPrompt/> on the "order placed" screen
 *   • when the customer taps "Tell me when it's back" — the alert itself asks
 * Every launch while signed in, a phone that ALREADY allowed notifications
 * re-registers silently (ensurePushRegistered), which keeps it "seen" on the
 * server and picks up a changed token. That never shows a prompt.
 *
 * Needs a development or store build with an EAS project id (app.json →
 * extra.eas.projectId). In Expo Go or on web this is a quiet no-op: every
 * function resolves, nothing throws, nothing is shown.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import type * as NotificationsTypes from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { api } from '../api/client';
import { isExpoPushToken, type PermissionState } from './pushRules';
import { loadNotifications } from './native';

const TOKEN_KEY = 'roavion.pushToken';
const DISMISSED_KEY = 'roavion.pushPromptDismissed';

function projectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId || Constants.easConfig?.projectId || null;
}

export async function permissionState(): Promise<PermissionState | null> {
  const Notifications = loadNotifications();
  if (!Notifications) return null;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status as PermissionState;
  } catch {
    return null;
  }
}

async function ensureAndroidChannel(Notifications: typeof NotificationsTypes) {
  if (Platform.OS !== 'android') return;
  // The server sends on the 'default' channel; Android needs it to exist to show a heads-up.
  await Notifications.setNotificationChannelAsync('default', {
    name: 'Order updates',
    importance: Notifications.AndroidImportance.HIGH,
  }).catch(() => {});
}

/** Get this phone's token and save it for the signed-in customer. */
async function register(Notifications: typeof NotificationsTypes): Promise<boolean> {
  const id = projectId();
  if (!id) return false; // no EAS project yet — see the PR notes
  await ensureAndroidChannel(Notifications);
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  if (!isExpoPushToken(token)) return false;
  await api.post('/app-push/devices', { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
  await SecureStore.setItemAsync(TOKEN_KEY, token).catch(() => {});
  return true;
}

/**
 * Ask (if not decided yet) and register. Returns true when this phone will get
 * notifications. Never throws.
 */
export async function enablePush(): Promise<boolean> {
  const Notifications = loadNotifications();
  if (!Notifications) return false;
  try {
    let status = await permissionState();
    if (status === 'undetermined') {
      status = (await Notifications.requestPermissionsAsync()).status as PermissionState;
    }
    if (status !== 'granted') return false;
    return await register(Notifications);
  } catch {
    return false;
  }
}

/** Launch / sign-in: re-register only if already allowed. Never asks, never throws. */
export async function ensurePushRegistered(): Promise<void> {
  const Notifications = loadNotifications();
  if (!Notifications) return;
  try {
    if ((await permissionState()) === 'granted') await register(Notifications);
  } catch {
    /* next launch tries again */
  }
}

/** Sign-out: stop sending this customer's updates to this phone. Call BEFORE logging out. */
export async function disablePushForThisPhone(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (!token) return;
    await api.del(`/app-push/devices/${encodeURIComponent(token)}`);
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    /* the server also drops a phone that signs in as someone else, and stale phones daily */
  }
}

/** Settings: is this phone registered for the signed-in customer's alerts? Never throws. */
export async function isRegisteredOnThisPhone(): Promise<boolean> {
  try {
    return (await permissionState()) === 'granted' && !!(await SecureStore.getItemAsync(TOKEN_KEY));
  } catch {
    return false;
  }
}

export async function wasPromptDismissed(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(DISMISSED_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function dismissPrompt(): Promise<void> {
  await SecureStore.setItemAsync(DISMISSED_KEY, '1').catch(() => {});
}
