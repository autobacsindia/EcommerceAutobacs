/** Write a text file (a CSV) into the cache and open the phone's share sheet. The file is deleted afterwards: it can hold customers' details. */
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { onTrip } from '../settings/lockRules';

export async function shareCsv(text: string, fileName: string): Promise<void> {
  if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) throw new Error('This device cannot share a file.');
  const f = new File(Paths.cache, fileName);
  if (f.exists) f.delete();
  f.create();
  f.write(text);
  try {
    await onTrip(() => Sharing.shareAsync(f.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: fileName }));
  } finally {
    // Android's share sheet answers before the other app has read the file, so it goes after a while.
    setTimeout(() => { try { if (f.exists) f.delete(); } catch { /* the phone clears its cache itself */ } }, 5 * 60_000);
  }
}
