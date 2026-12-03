/** A message found by search or mentions: which chat, who, when; tap opens it (and its thread). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { Message } from '../api/types';
import { listTime, senderName } from '../lib/format';
import { splitMentions } from '../lib/mentions';
import { plainText } from '../lib/richText';
import { colors, font, spacing } from '../theme';
import { Avatar } from '../ui/chat';

export function ResultRow({ m, names }: { m: Message; names: string[] }) {
  const channelId = m.channel ?? m.channelId;
  const open = () =>
    // Lands on the message itself (tinted), or in its thread for a reply.
    router.push({ pathname: '/chat/[id]', params: { id: channelId, ...(m.threadRoot ? { thread: m.threadRoot } : { msg: m.id, at: String(m.seq) }) } });
  // A direct message is named after the sender already ("Priya in Priya" says nothing).
  const where = m.channelName && m.channelName !== senderName(m) ? m.channelName : '';
  return (
    <Pressable onPress={open} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }]} accessibilityRole="button">
      <Avatar name={senderName(m)} url={m.sender?.avatarUrl} size={38} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={styles.top}>
          <Text style={styles.name} numberOfLines={1}>
            {senderName(m)}
            <Text style={styles.where}>{where ? `  in ${where}` : ''}</Text>
          </Text>
          <Text style={styles.time}>{listTime(m.createdAt)}</Text>
        </View>
        <Text style={styles.text} numberOfLines={3}>
          {m.deleted
            ? 'Message deleted'
            : splitMentions(plainText(m.text || '') || '📎 File', names).map((p, i) => (
                <Text key={i} style={p.mention ? styles.mention : undefined}>{p.text}</Text>
              ))}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 12, backgroundColor: colors.white },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  name: { flex: 1, fontFamily: font.bold, fontSize: 14.5, color: colors.ink },
  where: { fontFamily: font.regular, color: colors.muted },
  time: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  text: { fontFamily: font.regular, fontSize: 14.5, lineHeight: 20, color: colors.ink2 },
  mention: { fontFamily: font.bold, color: colors.green },
});
