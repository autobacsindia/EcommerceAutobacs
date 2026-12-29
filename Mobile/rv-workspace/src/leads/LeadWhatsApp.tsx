/** A website lead's WhatsApp chat (RV web LeadWhatsAppLink): their last message and the way in. */
import { View } from 'react-native';
import { router } from 'expo-router';
import type { LeadWhatsAppChat } from '../api/types';
import { formatWhen } from '../lib/dates';
import { spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';

export function LeadWhatsApp({ chat }: { chat: LeadWhatsAppChat }) {
  const p = chat.preview;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <T kind="label">WhatsApp chat · {formatWhen(chat.lastMessageAt)}</T>
        {chat.needsHuman ? <Chip label="Needs a person" tone="bad" /> : null}
      </View>
      {p ? <T kind="small" numberOfLines={2}>{p.dir === 'in' ? 'Customer: ' : 'Us: '}{p.text || (p.type !== 'text' ? 'Photo, voice note or file' : '')}</T> : null}
      <Button label="Open chat" icon="logo-whatsapp" onPress={() => router.push({ pathname: '/whatsapp-chat/[phone]', params: { phone: chat.phone } })} />
    </Card>
  );
}
