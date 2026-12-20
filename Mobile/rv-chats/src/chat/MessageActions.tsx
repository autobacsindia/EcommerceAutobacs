/**
 * Long-press on a message (WhatsApp / iMessage style): the chat dims, a row of
 * quick reactions springs up above a copy of the message, and the actions sit
 * underneath as one tidy card with icons. A "+" opens more emoji.
 *
 * The same on iPhone and Android, unlike the native action sheet it replaces
 * — which on Android could only show a plain list. Pure UI: every action is
 * passed in by MessageList, which owns what they do.
 */
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn, FadeInDown, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Message } from '../api/types';
import { senderName } from '../lib/format';
import { plainText } from '../lib/richText';
import { colors, font, radius, spacing } from '../theme';
import { tapHaptic } from './haptics';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🙏', '✅', '👀'];
/** The "+" picker: the reactions staff actually use at work, not the whole Unicode table. */
export const MORE_REACTIONS = [
  '🔥', '🎉', '👏', '💯', '😊', '😍', '🤝', '💪', '😮', '😢', '😅', '🤔',
  '🙌', '👌', '✔️', '❌', '⚠️', '⏳', '🚗', '🛞', '📦', '💰', '📞', '⭐',
  '😀', '😁', '🤣', '😉', '😎', '🥳', '😇', '🤗', '🙂', '😐', '😬', '🙄',
  '😴', '😤', '😡', '🥺', '😭', '😱', '🤯', '🤦', '🤷', '🫡', '👋', '✌️',
  '👎', '🤞', '🙋', '💡', '📌', '📅', '🚀', '🏆', '🎯', '❤️‍🔥', '💚',
];

export type MessageAction = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  run: () => void;
  destructive?: boolean;
};

export function MessageActions({
  message,
  meId,
  actions,
  onReact,
  onClose,
}: {
  message: Message | null;
  meId: string;
  actions: MessageAction[];
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onClose: () => void;
}) {
  const { top, bottom } = useSafeAreaInsets();
  const [more, setMore] = useState(false);
  const [shownFor, setShownFor] = useState<string | null>(null);
  if ((message?.id ?? null) !== shownFor) {
    setShownFor(message?.id ?? null);
    setMore(false);
  }
  if (!message) return null;
  const canReact = !message.deleted && !message.pending;
  const mine = (e: string) => message.reactions.some((r) => r.emoji === e && r.userIds.includes(meId));
  const react = (e: string) => {
    tapHaptic();
    onClose();
    onReact(message, e, !mine(e));
  };
  const preview = message.deleted
    ? 'This message was deleted'
    : plainText(message.text) || (message.attachments.length ? `📎 ${message.attachments[0].name}` : '');

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Animated.View entering={FadeIn.duration(140)} style={StyleSheet.absoluteFill}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <View style={[styles.stack, { paddingTop: top + spacing.xl, paddingBottom: bottom + spacing.lg }]} pointerEvents="box-none">
        {canReact ? (
          <Animated.View entering={ZoomIn.springify().damping(16).stiffness(220)} style={styles.bar} accessibilityRole="menu" accessibilityLabel="React">
            {QUICK_REACTIONS.map((e) => (
              <Pressable
                key={e}
                onPress={() => react(e)}
                style={({ pressed }) => [styles.emojiBtn, mine(e) && styles.emojiOn, pressed && styles.emojiPressed]}
                accessibilityRole="menuitem"
                accessibilityLabel={mine(e) ? `Remove ${e}` : `React ${e}`}
                hitSlop={2}
              >
                <Text style={styles.emoji}>{e}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => setMore((v) => !v)}
              style={({ pressed }) => [styles.emojiBtn, styles.plus, pressed && styles.emojiPressed]}
              accessibilityRole="button"
              accessibilityLabel={more ? 'Fewer emoji' : 'More emoji'}
            >
              <Ionicons name={more ? 'close' : 'add'} size={22} color={colors.ink2} />
            </Pressable>
          </Animated.View>
        ) : null}

        {more ? (
          <Animated.View entering={FadeInDown.duration(160)} style={styles.moreWrap}>
            <ScrollView contentContainerStyle={styles.moreGrid} bounces={false}>
              {MORE_REACTIONS.map((e) => (
                <Pressable key={e} onPress={() => react(e)} style={({ pressed }) => [styles.moreBtn, mine(e) && styles.emojiOn, pressed && styles.emojiPressed]} accessibilityLabel={`React ${e}`}>
                  <Text style={styles.emoji}>{e}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </Animated.View>
        ) : (
          <Animated.View entering={FadeInDown.duration(180)} style={styles.preview}>
            <Text style={styles.previewBy} numberOfLines={1}>{message.sender?.id === meId ? 'You' : senderName(message)}</Text>
            <Text style={styles.previewText} numberOfLines={4}>{preview}</Text>
          </Animated.View>
        )}

        <Animated.View entering={FadeInDown.delay(40).duration(200)} style={styles.card}>
          <ScrollView bounces={false} style={{ maxHeight: 420 }}>
            {actions.map((a, i) => (
              <Pressable
                key={a.key}
                onPress={() => {
                  onClose();
                  a.run();
                }}
                style={({ pressed }) => [styles.item, i > 0 && styles.itemLine, pressed && { backgroundColor: colors.page }]}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.itemText, a.destructive && { color: colors.bad }]}>{a.label}</Text>
                <Ionicons name={a.icon} size={20} color={a.destructive ? colors.bad : colors.ink2} />
              </Pressable>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.backdrop },
  stack: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing.lg, gap: spacing.sm },
  bar: {
    flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 2, padding: 5, borderRadius: radius.pill,
    backgroundColor: colors.surface, elevation: 8, shadowColor: colors.shadow, shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
  },
  emojiBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  emojiOn: { backgroundColor: colors.greenSoft },
  emojiPressed: { transform: [{ scale: 1.25 }] },
  plus: { backgroundColor: colors.page },
  emoji: { fontSize: 26 },
  moreWrap: { alignSelf: 'center', maxWidth: 340, maxHeight: 280, borderRadius: radius.xl, backgroundColor: colors.surface, overflow: 'hidden' },
  moreGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', padding: spacing.sm, gap: 2 },
  moreBtn: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  preview: {
    alignSelf: 'center', width: '100%', maxWidth: 360, backgroundColor: colors.bubbleTheirs, borderRadius: radius.lg, padding: spacing.md, gap: 2,
  },
  previewBy: { fontFamily: font.bold, fontSize: 13, color: colors.greenText },
  previewText: { fontFamily: font.regular, fontSize: 15, lineHeight: 21, color: colors.ink },
  card: { alignSelf: 'center', width: '100%', maxWidth: 360, backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: 13 },
  itemLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  itemText: { fontFamily: font.medium, fontSize: 16, color: colors.ink },
});
