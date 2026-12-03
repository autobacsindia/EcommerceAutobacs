/**
 * The Expo push token this phone registered, remembered so sign-out can tell
 * the server to forget it (a shared phone must stop showing the last person's
 * work). SecureStore on the phone; nothing on web (no push there).
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'rv-workspace.push-token';

export const savedToken = {
  async get(): Promise<string | null> {
    if (Platform.OS === 'web') return null;
    try { return await SecureStore.getItemAsync(KEY); } catch { return null; }
  },
  async set(token: string | null): Promise<void> {
    if (Platform.OS === 'web') return;
    try {
      if (token) await SecureStore.setItemAsync(KEY, token);
      else await SecureStore.deleteItemAsync(KEY);
    } catch { /* best effort */ }
  },
};
