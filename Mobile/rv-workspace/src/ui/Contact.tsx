/**
 * Call / WhatsApp / email buttons for a customer or lead. Opens the phone's own
 * dialer or WhatsApp — the app never sends a message itself. On a lead, pass `onCall`
 * (sales/useNoteCall) so the call counts toward the daily target.
 */
import { Linking, View } from 'react-native';
import { dialable, whatsappNumber } from '../lib/format';
import { spacing } from '../theme';
import { Button } from './index';

export function ContactButtons({ phone, email, onCall, noMessages = false }: { phone?: string | null; email?: string | null; onCall?: () => void; /** Replied STOP on WhatsApp: no WhatsApp button. */ noMessages?: boolean }) {
  const tel = dialable(phone);
  const wa = noMessages ? null : whatsappNumber(phone);
  const mail = (email ?? '').trim();
  if (!tel && !mail) return null;
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
      {tel ? <Button label="Call" icon="call-outline" variant="primary" style={{ flexGrow: 1 }} onPress={() => { onCall?.(); void Linking.openURL(`tel:${tel}`); }} /> : null}
      {wa ? <Button label="WhatsApp" icon="logo-whatsapp" style={{ flexGrow: 1 }} onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} /> : null}
      {mail ? <Button label="Email" icon="mail-outline" style={{ flexGrow: 1 }} onPress={() => void Linking.openURL(`mailto:${mail}`)} /> : null}
    </View>
  );
}
