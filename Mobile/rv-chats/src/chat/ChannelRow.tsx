/**
 * One chat in the list: photo (with a green dot when they have chat open),
 * name, time, the last message (or their draft / "typing…"), and on the right
 * the pin, mute and unread badges. Long-press opens the row's menu (pin, mute,
 * mark read) — handled by the list.
 */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Channel } from '../api/types';
import { badgeCount, listTime, previewLine, updatesUnread } from '../lib/format';
import { plainText } from '../lib/richText';
import { colors, font, spacing } from '../theme';
import { Avatar, Badge, ReadTick } from '../ui/chat';
import { tickFor } from '../lib/timeline';
import { channelPhoto } from '../lib/channels';
import { chatLook, type ChatLook } from '../lib/chatLook';
import { Pressable, Text } from '../ui/selectable';

/** The chat's own icon and colour (groups, spaces, between teams); null for a person. */
export function channelIcon(c: Channel): ChatLook | null {
  return chatLook(c);
}

type Props = {
  c: Channel;
  onPress: (c: Channel) => void;
  onLongPress?: (c: Channel) => void;
  /** Unsent words here, if any. */
  draft?: string;
  pinned?: boolean;
  /** The other person in a 1-to-1 has chat open. */
  online?: boolean;
  /** "Priya is typing…" — replaces the preview while it lasts. */
  typing?: string;
  /** The Order updates tab: the count and the line under the name are about the space's order updates. */
  updates?: boolean;
};

function Row({ c, onPress, onLongPress, draft, pinned, online, typing, updates }: Props) {
  const count = updates ? updatesUnread(c) : badgeCount(c);
  const muted = c.notify === 'off';
  const mentionsOnly = c.notify === 'mentions';
  const mentioned = c.unreadMentions > 0 && !muted;
  const p = c.lastPreview;
  const mineLast = !!p?.mine && !p.deleted && draft === undefined && !typing;
  const label = [
    c.name,
    online ? 'online' : null,
    pinned ? 'pinned' : null,
    muted ? 'muted' : null,
    count ? `${count} unread` : null,
    mentioned ? 'you were mentioned' : null,
    draft !== undefined ? 'draft' : null,
  ].filter(Boolean).join(', ');

  return (
    <Pressable
      onPress={() => onPress(c)}
      onLongPress={onLongPress ? () => onLongPress(c) : undefined}
      delayLongPress={350}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={onLongPress ? 'Long-press to pin, mute or mark read' : undefined}
    >
      <View>
        <Avatar name={c.name} url={channelPhoto(c)} icon={channelIcon(c)} size={52} />
        {online ? <View style={styles.dot} /> : null}
      </View>
      <View style={styles.mid}>
        <View style={styles.top}>
          <Text style={[styles.name, count > 0 && styles.nameUnread]} numberOfLines={1}>{c.name}</Text>
          <Text style={[styles.time, count > 0 && styles.timeUnread]}>{listTime(c.lastMessageAt)}</Text>
        </View>
        <View style={styles.top}>
          {updates ? (
            <Text style={[styles.preview, count > 0 && { color: colors.ink2 }]} numberOfLines={1}>
              {count > 0 ? `${count} new order update${count === 1 ? '' : 's'}` : 'Order updates'}
            </Text>
          ) : typing ? (
            <Text style={styles.typing} numberOfLines={1}>{typing}</Text>
          ) : draft !== undefined ? (
            <Text style={styles.preview} numberOfLines={1}>
              <Text style={styles.draft}>Draft</Text>
              {draft ? `: ${plainText(draft)}` : ''}
            </Text>
          ) : (
            <View style={styles.previewRow}>
              {mineLast ? (
                <View style={{ marginRight: 3 }}>
                  <ReadTick tick={tickFor({ seq: c.lastMessageSeq }, c.othersReadSeq)} size={16} />
                </View>
              ) : null}
              <Text style={[styles.preview, count > 0 && { color: colors.ink2 }]} numberOfLines={1}>
                {mineLast ? previewLine(c).replace(/^You: /, '') : previewLine(c)}
              </Text>
            </View>
          )}
          <View style={styles.right}>
            {muted ? <Ionicons name="volume-mute" size={15} color={colors.muted} accessibilityLabel="Muted" /> : null}
            {mentionsOnly ? <Ionicons name="at" size={14} color={colors.muted} /> : null}
            {pinned ? <Ionicons name="pin" size={14} color={colors.muted} style={styles.pin} /> : null}
            {mentioned ? (
              <View style={styles.at}>
                <Text style={styles.atText}>@</Text>
              </View>
            ) : null}
            <Badge count={count} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

export const ChannelRow = memo(Row);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 11, backgroundColor: colors.surface },
  pressed: { backgroundColor: colors.greenSoft },
  dot: {
    position: 'absolute', right: 1, bottom: 1, width: 14, height: 14, borderRadius: 7,
    backgroundColor: colors.greenOnDark, borderWidth: 2.5, borderColor: colors.surface,
  },
  mid: { flex: 1, gap: 3, minWidth: 0 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  name: { flex: 1, fontFamily: font.medium, fontSize: 16.5, color: colors.ink },
  nameUnread: { fontFamily: font.bold },
  time: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  timeUnread: { color: colors.greenText, fontFamily: font.bold },
  previewRow: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  preview: { flexShrink: 1, flexGrow: 1, fontFamily: font.regular, fontSize: 14, color: colors.muted },
  typing: { flex: 1, fontFamily: font.medium, fontSize: 14, color: colors.greenText },
  draft: { fontFamily: font.bold, color: colors.bad },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pin: { transform: [{ rotate: '45deg' }] },
  at: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  atText: { color: colors.white, fontFamily: font.bold, fontSize: 13, lineHeight: 16 },
});
