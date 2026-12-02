import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Channel } from '../api/types';
import { badgeCount, listTime, previewLine } from '../lib/format';
import { plainText } from '../lib/richText';
import { colors, font, spacing } from '../theme';
import { Avatar, Badge } from '../ui/chat';

export function channelIcon(c: Channel): 'people' | 'megaphone' | 'chatbubbles' | undefined {
  if (c.kind === 'dm' && !c.group) return undefined;
  if (c.key === 'company') return 'megaphone';
  return c.group || c.kind === 'space' ? 'people' : 'chatbubbles';
}

function Row({ c, onPress, draft }: { c: Channel; onPress: (c: Channel) => void; /** Unsent words here, if any. */ draft?: string }) {
  const count = badgeCount(c);
  const quiet = c.notify !== 'all';
  return (
    <Pressable
      onPress={() => onPress(c)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }]}
      accessibilityRole="button"
      accessibilityLabel={`${c.name}${count ? `, ${count} unread` : ''}${draft !== undefined ? ', draft' : ''}`}
    >
      <Avatar name={c.name} url={c.partner?.avatarUrl} icon={channelIcon(c)} />
      <View style={styles.mid}>
        <View style={styles.top}>
          <Text style={[styles.name, count > 0 && { fontFamily: font.bold }]} numberOfLines={1}>{c.name}</Text>
          <Text style={[styles.time, count > 0 && { color: colors.green, fontFamily: font.bold }]}>{listTime(c.lastMessageAt)}</Text>
        </View>
        <View style={styles.top}>
          {draft !== undefined ? (
            <Text style={styles.preview} numberOfLines={1}>
              <Text style={styles.draft}>Draft</Text>
              {draft ? `: ${plainText(draft)}` : ''}
            </Text>
          ) : (
            <Text style={[styles.preview, count > 0 && { color: colors.ink2 }]} numberOfLines={1}>{previewLine(c)}</Text>
          )}
          <View style={styles.right}>
            {quiet ? <Ionicons name={c.notify === 'off' ? 'notifications-off-outline' : 'at'} size={14} color={colors.muted} /> : null}
            <Badge count={count} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

export const ChannelRow = memo(Row);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10, backgroundColor: colors.white },
  mid: { flex: 1, gap: 3, borderBottomWidth: 0 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  name: { flex: 1, fontFamily: font.medium, fontSize: 16, color: colors.ink },
  time: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  preview: { flex: 1, fontFamily: font.regular, fontSize: 14, color: colors.muted },
  draft: { fontFamily: font.bold, color: colors.bad },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
