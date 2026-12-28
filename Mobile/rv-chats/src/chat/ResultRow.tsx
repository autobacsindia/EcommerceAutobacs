/** A message found by search or mentions: which chat, who, when; tap opens it (and its thread). */
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import type { Message } from '../api/types';
import { listTime, senderName } from '../lib/format';
import { messageParams } from '../lib/openView';
import { splitMentions } from '../lib/mentions';
import { plainText } from '../lib/richText';
import { colors, font, spacing } from '../theme';
import { Avatar } from '../ui/chat';
import { Pressable, Text } from '../ui/selectable';

/** `unread`: an @mention I have not read yet — a green dot and a soft tint, like an unread notification. */
export function ResultRow({ m, names, unread = false, onPress, note }: { m: Message; names: string[]; unread?: boolean; onPress?: () => void; note?: string }) {
  const channelId = m.channel ?? m.channelId;
  const open = () =>
    // Lands on the message itself (tinted), or in its thread for a reply.
    router.push({ pathname: '/chat/[id]', params: messageParams(m, channelId) });
  // A direct message is named after the sender already ("Priya in Priya" says nothing).
  const where = m.channelName && m.channelName !== senderName(m) ? m.channelName : '';
  return (
    <Pressable
      onPress={onPress ?? open}
      style={({ pressed }) => [styles.row, unread && styles.unread, pressed && { backgroundColor: colors.greenSoft }]}
      accessibilityRole="button"
      accessibilityHint={unread ? 'Unread' : undefined}
    >
      <Avatar name={senderName(m)} url={m.sender?.avatarUrl} size={38} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.top}>
          <Text style={styles.name} numberOfLines={1}>
            {senderName(m)}
            <Text style={styles.where}>{where ? `  in ${where}` : ''}</Text>
          </Text>
          <View style={styles.right}>
            {unread ? <View style={styles.dot} /> : null}
            <Text style={[styles.time, unread && styles.timeUnread]}>{listTime(m.createdAt)}</Text>
          </View>
        </View>
        <Text style={styles.text} numberOfLines={3}>
          {m.deleted
            ? 'Message deleted'
            : splitMentions(plainText(m.text || '') || '📎 File', names).map((p, i) => (
                <Text key={i} style={p.mention ? styles.mention : undefined}>{p.text}</Text>
              ))}
        </Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 12, backgroundColor: colors.surface },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  name: { flex: 1, fontFamily: font.bold, fontSize: 14.5, color: colors.ink },
  where: { fontFamily: font.regular, color: colors.muted },
  time: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  timeUnread: { fontFamily: font.bold, color: colors.greenText },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green },
  unread: { backgroundColor: colors.page },
  text: { fontFamily: font.regular, fontSize: 14.5, lineHeight: 20, color: colors.ink2 },
  note: { fontFamily: font.bold, fontSize: 12.5, color: colors.greenText },
  mention: { fontFamily: font.bold, color: colors.greenText },
});
