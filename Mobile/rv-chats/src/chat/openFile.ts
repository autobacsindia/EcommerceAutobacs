/**
 * Open a chat file on the phone. Files are private to the chat, so it is
 * downloaded with the Bearer header into the app's cache first, then:
 *   Android  the phone's viewer for that type (VIEW intent); none → share sheet
 *   iOS      the share sheet (Quick Look previews PDFs, Office files, videos)
 *   web      a new tab (preview surface only)
 */
import { Platform, Linking } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as IntentLauncher from 'expo-intent-launcher';
import { File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { fileSource } from '../api';
import type { Attachment } from '../api/types';

const FLAG_GRANT_READ_URI_PERMISSION = 1;

const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';

export async function openChatFile(a: Pick<Attachment, 'url' | 'name' | 'mime'>): Promise<void> {
  const src = await fileSource(a.url);
  if (Platform.OS === 'web') {
    await Linking.openURL(src.uri);
    return;
  }
  const dest = new File(Paths.cache, `${Date.now()}-${safeName(a.name)}`);
  const out = await File.downloadFileAsync(src.uri, dest, { headers: src.headers });
  if (Platform.OS === 'android') {
    try {
      const data = await getContentUriAsync(out.uri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data, type: a.mime, flags: FLAG_GRANT_READ_URI_PERMISSION });
      return;
    } catch {
      // No app for this type: fall back to "open with / share".
    }
  }
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(out.uri, { mimeType: a.mime, dialogTitle: a.name });
}
