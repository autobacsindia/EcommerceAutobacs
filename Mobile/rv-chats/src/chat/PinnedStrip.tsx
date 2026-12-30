/**
 * The chat's pinned messages, under its header (as on the website): the newest
 * on one line, all of them when opened. Tap one to go to it. Nothing pinned,
 * nothing shown.
 */
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { Message } from '../api/types';
import { listTime, senderName } from '../lib/format';
import { plainText } from '../lib/richText';
import { keys } from '../state/keys';
import { colors, font, spacing } from '../theme';
import { Pressable, Text } from '../ui/selectable';

const preview = (m: Message) => plainText(m.text) || (m.attachments.length ? '📎 Shared a file' : '');

export function PinnedStrip({ channelId, onJump }: { channelId: string; onJump: (m: Message) => void }) {
  const qc = useQueryClient();
  const pins = useQuery({ queryKey: keys.pins(channelId), queryFn: () => api.pins(channelId) }).data ?? [];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!pins.length) return null;
  const unpin = (m: Message) => {
    setBusy(m.id);
    api.pin(m.id, false)
      .then(() => Promise.all([keys.pins(channelId), keys.timeline(channelId)].map((queryKey) => qc.invalidateQueries({ queryKey }))))
      .catch((e) => Alert.alert('Not unpinned', errorMessage(e)))
      .finally(() => setBusy(null));
  };
  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        style={styles.head}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${pins.length} pinned. ${open ? 'Hide' : 'Show'} pinned messages`}
      >
        <Ionicons name="pin" size={16} color={colors.greenText} />
        <Text style={styles.line} numberOfLines={1}><Text style={styles.by}>{senderName(pins[0])}: </Text>{preview(pins[0])}</Text>
        <Text style={styles.count}>{pins.length} pinned</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
      </Pressable>
      {open ? (
        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
          {pins.map((m) => (
            <View key={m.id} style={styles.row}>
              <Pressable
                style={{ flex: 1 }}
                onPress={() => {
                  setOpen(false);
                  onJump(m);
                }}
                accessibilityRole="button"
                accessibilityHint="Goes to the message"
              >
                <Text style={styles.small} numberOfLines={1}>
                  {senderName(m)} · {listTime(m.createdAt)}{m.pinned?.by ? ` · pinned by ${m.pinned.by}` : ''}
                </Text>
                <Text style={styles.text} numberOfLines={2}>{preview(m)}</Text>
              </Pressable>
              <Pressable onPress={() => unpin(m)} disabled={busy !== null} hitSlop={8} style={[styles.unpin, busy !== null && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel="Unpin">
                <Ionicons name="close" size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.lg, minHeight: 42 },
  line: { flex: 1, fontFamily: font.regular, fontSize: 13.5, color: colors.ink },
  by: { fontFamily: font.bold },
  count: { fontFamily: font.medium, fontSize: 12, color: colors.muted },
  list: { maxHeight: 240 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  small: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  text: { fontFamily: font.regular, fontSize: 14, color: colors.ink },
  unpin: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
});
