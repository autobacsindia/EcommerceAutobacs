/** Opens pages and files outside the app. Nothing here changes what the app says about an order. */
import { Linking, Platform } from 'react-native';
import { API_URL, signedInHeaders } from '../api/client';
import { notify } from '../lib/dialog';
import { SUPPORT, waDigits } from '../lib/support';
import { invoiceFilePath } from './api';
import { shop } from './index';
import { webLink } from './rules';

/** In the phone's own browser. */
export async function openWeb(url: string | null): Promise<boolean> {
  const safe = webLink(url);
  if (safe) {
    try {
      await Linking.openURL(safe);
      return true;
    } catch { /* said below */ }
  }
  notify('Could not open the link', 'Ask our sales team to send it again.');
  return false;
}

export async function openInvoice(orderId: string, number: string): Promise<void> {
  const r = await shop.invoice(orderId);
  if ('url' in r) { await openWeb(r.url); return; }
  if (Platform.OS === 'web') { notify('Open this invoice in the phone app'); return; }
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const file = await File.downloadFileAsync(`${API_URL}${invoiceFilePath(orderId)}`, new File(Paths.cache, `invoice-${number.replace(/[^\w-]+/g, '_')}.pdf`), { headers: await signedInHeaders(), idempotent: true });
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}

/** WhatsApp when a number is set in app.json, else email. */
export async function askSales(message: string): Promise<void> {
  const wa = SUPPORT.whatsapp ? `https://wa.me/${waDigits(SUPPORT.whatsapp)}?text=${encodeURIComponent(message)}` : '';
  try {
    await Linking.openURL(wa || `mailto:${SUPPORT.email}?subject=${encodeURIComponent('Carkart')}&body=${encodeURIComponent(message)}`);
  } catch {
    notify('Could not open your mail app', `Write to ${SUPPORT.email}.`);
  }
}
