/** An Instagram lead's chat (RV web LeadInstagramInfo): their last message, how long we can reply, and the way in. */
import { View } from 'react-native';
import { router } from 'expo-router';
import type { LeadInstagramChat } from '../api/types';
import { formatWhen } from '../lib/dates';
import { isReplyUrgent, replyTimeText } from '../lib/instagram';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';

export function LeadInstagram({ chat }: { chat: LeadInstagramChat }) {
  const p = chat.preview;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <T kind="label">Instagram chat · {formatWhen(chat.lastMessageAt)}</T>
        {chat.needsHuman ? <Chip label="Needs a person" tone="bad" /> : null}
      </View>
      {p ? <T kind="small" numberOfLines={2}>{p.dir === 'in' ? 'Customer: ' : 'Us: '}{p.text || (p.type !== 'text' ? 'Photo, voice note or post' : '')}</T> : null}
      <T kind="small" style={isReplyUrgent(chat.replyUntil) ? { color: colors.bad } : undefined}>
        {replyTimeText(chat.replyUntil)}{chat.replyUntil ? '' : '. Reply in the Instagram app.'}
      </T>
      <Button label="Open Instagram chat" icon="logo-instagram" variant="primary" onPress={() => router.push({ pathname: '/instagram-chat/[id]', params: { id: chat.id } })} />
    </Card>
  );
}
