/**
 * Pay papers (payslip, yearly salary statement): send a downloaded PDF to
 * another app — WhatsApp, mail, Drive — through the phone's share sheet, for a
 * loan, a rent agreement or tax filing.
 *
 * The file is the one already downloaded with the signed-in login
 * (src/punch/storage.ts `downloadToCache`); nothing is uploaded anywhere by the app.
 */
import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { onTrip } from '../settings/lockRules';

export const SHARE_UNAVAILABLE = 'Sharing is not available on this phone.';

export async function sharePdf(uri: string, title: string): Promise<void> {
  if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) throw new Error(SHARE_UNAVAILABLE);
  await onTrip(() => Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title }));
}
