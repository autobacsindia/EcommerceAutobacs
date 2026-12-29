/** Hand a downloaded photo to the phone's share sheet (WhatsApp, email). Same package as the PDFs and CSVs. */
import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { onTrip } from '../settings/lockRules';

export async function sharePhoto(uri: string, title: string, mime: string): Promise<void> {
  if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) throw new Error('This device cannot share a photo.');
  await onTrip(() => Sharing.shareAsync(uri, { mimeType: mime, dialogTitle: title }));
}
