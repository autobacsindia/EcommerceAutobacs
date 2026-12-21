/**
 * Open a chat file on the phone. Files are private to the chat, so it is
 * downloaded with the Bearer header into the app's cache first, then:
 *   Android  the phone's viewer for that type (VIEW intent); none → share sheet
 *   iOS      the share sheet (Quick Look previews PDFs, Office files, videos)
 *   web      a new tab (preview surface only)
 */
import { Alert, Platform, Linking } from 'react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { fileSource } from '../api';
import type { Attachment } from '../api/types';
import { isRiskyFile } from '../lib/files';
import { hasNativeModule } from '../lib/nativeModule';

const FLAG_GRANT_READ_URI_PERMISSION = 1;

const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';

/** Programs and scripts can harm the phone: open one only after a yes. */
const okToOpen = (name: string): Promise<boolean> =>
  !isRiskyFile(name) ? Promise.resolve(true) : new Promise((resolve) => {
    Alert.alert('This is a program or script', `"${name}" can harm your phone or computer if it is not genuine. Open it only if you know who made it and were expecting it.`, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Download', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });

export async function openChatFile(a: Pick<Attachment, 'url' | 'name' | 'mime'>): Promise<void> {
  if (!(await okToOpen(a.name))) return;
  const src = await fileSource(a.url);
  if (Platform.OS === 'web') {
    await Linking.openURL(src.uri);
    return;
  }
  const dest = new File(Paths.cache, `${Date.now()}-${safeName(a.name)}`);
  const out = await File.downloadFileAsync(src.uri, dest, { headers: src.headers });
  // Lazy: Expo Go may not ship expo-intent-launcher's native half.
  if (Platform.OS === 'android' && hasNativeModule('ExpoIntentLauncher')) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const IntentLauncher = require('expo-intent-launcher') as typeof import('expo-intent-launcher');
      const data = await getContentUriAsync(out.uri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data, type: a.mime, flags: FLAG_GRANT_READ_URI_PERMISSION });
      return;
    } catch {
      // No app for this type: fall back to "open with / share".
    }
  }
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(out.uri, { mimeType: a.mime, dialogTitle: a.name });
}

/** Hand a chat file to another app (WhatsApp, email…). Returns why it could not, or null. */
export async function shareChatFile(a: Pick<Attachment, 'url' | 'name' | 'mime'>): Promise<string | null> {
  if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) return 'Sharing works in the phone app.';
  const src = await fileSource(a.url);
  const out = await File.downloadFileAsync(src.uri, new File(Paths.cache, `${Date.now()}-${safeName(a.name)}`), { headers: src.headers });
  await Sharing.shareAsync(out.uri, { mimeType: a.mime, dialogTitle: a.name });
  return null;
}

/** Photos and videos can go to the phone's gallery; other files open / share instead. */
export const canSaveToGallery = (mime: string): boolean => /^(image|video)\//.test(mime);

/**
 * "Save to phone" (WhatsApp's Save): download the chat photo / video and put it
 * in the gallery. Asks for add-only permission (no reading of the gallery).
 * Returns why it could not, or null when saved.
 */
export async function saveToGallery(a: Pick<Attachment, 'url' | 'name' | 'mime'>): Promise<string | null> {
  if (Platform.OS === 'web') return 'Saving to the gallery works in the phone app.';
  if (!hasNativeModule('ExpoMediaLibrary')) return 'Update RV Chats to save photos to your phone.';
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const MediaLibrary = require('expo-media-library') as typeof import('expo-media-library');
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) return 'Allow RV Chats to add photos in your phone settings, then try again.';
  const src = await fileSource(a.url);
  const dest = new File(Paths.cache, `${Date.now()}-${safeName(a.name)}`);
  const out = await File.downloadFileAsync(src.uri, dest, { headers: src.headers });
  try {
    await MediaLibrary.saveToLibraryAsync(out.uri);
  } finally {
    try {
      out.delete();
    } catch {
      /* the cache clears it later */
    }
  }
  return null;
}
