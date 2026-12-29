/**
 * Show a downloaded file (a PDF, a photo, a video, a document).
 *   Android  hand it to the phone's viewer for its type (VIEW intent on a content:// uri,
 *            read permission granted just for that app); no viewer → share sheet
 *   iOS      the share sheet opens Quick Look, which previews the file
 *   web      not supported (preview surface only)
 */
import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as IntentLauncher from 'expo-intent-launcher';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { onTrip } from '../settings/lockRules';

const FLAG_GRANT_READ_URI_PERMISSION = 1;

export const openPdf = (uri: string, title: string): Promise<void> => openFile(uri, title, 'application/pdf');

export async function openFile(uri: string, title: string, mime: string): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      const data = await getContentUriAsync(uri);
      await onTrip(() => IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data,
        type: mime,
        flags: FLAG_GRANT_READ_URI_PERMISSION,
      }));
      return;
    } catch {
      // No app for this type installed: fall back to "open with / share".
    }
  }
  if (Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
    await onTrip(() => Sharing.shareAsync(uri, { mimeType: mime, ...(mime === 'application/pdf' ? { UTI: 'com.adobe.pdf' } : {}), dialogTitle: title }));
  }
}
