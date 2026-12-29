/**
 * "Who reacted" (WhatsApp): tap the emoji under a message and see everyone who
 * reacted — an "All" tab and one per emoji, my own row first ("Tap to remove").
 * The "+" adds another emoji. Drawn from the message itself, so it updates live
 * while it is open.
 */
import { useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Message } from '../api/types';
import { liveTab, reactionTotal, reactorsOf } from '../lib/reactions';
import { colors, font, radius, spacing } from '../theme';
import { Avatar } from '../ui/chat';
import { Sheet } from '../ui/Sheet';
import { EmojiGrid } from './EmojiGrid';
import { tapHaptic } from './haptics';
import { NO_PEOPLE, usePeople } from './hooks';
import { Pressable, Text } from '../ui/selectable';

export function ReactionsSheet({
  m, meId, initial, onReact, onClose,
}: {
  m: Message;
  meId: string;
  /** The emoji that was tapped: its tab opens first. */
  initial: string | null;
  onReact: (m: Message, emoji: string, on: boolean) => void;
  onClose: () => void;
}) {
  const people = usePeople().data ?? NO_PEOPLE;
  const [chosen, setChosen] = useState<string | null>(initial);
  const [adding, setAdding] = useState(false);
  const tab = liveTab(m.reactions, chosen);
  const total = reactionTotal(m.reactions);
  const rows = reactorsOf(m.reactions, people, meId, tab);
  const reacted = tab !== null && rows.some((r) => r.mine);

  if (adding) {
    return (
      <Sheet title="React" onClose={onClose}>
        <EmojiGrid
          onPick={(e) => {
            tapHaptic();
            onReact(m, e, true);
            onClose();
          }}
        />
      </Sheet>
    );
  }
  return (
    <Sheet title={total === 1 ? '1 reaction' : `${total} reactions`} onClose={onClose}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabsBar} contentContainerStyle={styles.tabs}>
        <Pressable onPress={() => setAdding(true)} style={styles.tab} accessibilityRole="button" accessibilityLabel="Add a reaction">
          <Ionicons name="add" size={20} color={colors.ink2} />
        </Pressable>
        {[{ emoji: null as string | null, n: total }, ...m.reactions.map((r) => ({ emoji: r.emoji as string | null, n: r.userIds.length }))].map((t) => (
          <Pressable
            key={t.emoji ?? 'all'}
            onPress={() => setChosen(t.emoji)}
            style={[styles.tab, tab === t.emoji && styles.tabOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t.emoji }}
            accessibilityLabel={`${t.emoji ?? 'All'}, ${t.n}`}
          >
            <Text style={[styles.tabText, tab === t.emoji && styles.tabTextOn]}>{t.emoji ?? 'All'} {t.n}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        style={styles.list}
        renderItem={({ item: r }) => (
          <Pressable
            disabled={!r.mine}
            onPress={() => {
              tapHaptic();
              onReact(m, r.emoji, false);
              if (total <= 1) onClose();
            }}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.page }]}
            accessibilityRole={r.mine ? 'button' : undefined}
            accessibilityLabel={`${r.mine ? 'You' : r.person?.name ?? 'Former member'}, ${r.emoji}${r.mine ? '. Tap to remove' : ''}`}
          >
            <Avatar name={r.person?.name ?? 'Former member'} url={r.person?.avatarUrl} size={42} />
            <View style={styles.who}>
              <Text style={styles.name} numberOfLines={1}>{r.mine ? 'You' : r.person?.name ?? 'Former member'}</Text>
              <Text style={styles.sub} numberOfLines={1}>{r.mine ? 'Tap to remove' : r.person?.teamLabel ?? ''}</Text>
            </View>
            <Text style={styles.emoji}>{r.emoji}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.none}>Nobody has reacted now.</Text>}
      />
      {tab !== null && !reacted ? (
        <Pressable
          onPress={() => {
            tapHaptic();
            onReact(m, tab, true);
          }}
          style={({ pressed }) => [styles.too, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <Text style={styles.tooText}>React with {tab} too</Text>
        </Pressable>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  tabsBar: { flexGrow: 0 },
  tabs: { gap: 8, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  tab: { minWidth: 44, height: 36, paddingHorizontal: 12, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.page },
  tabOn: { backgroundColor: colors.greenSoft },
  tabText: { fontFamily: font.medium, fontSize: 15, color: colors.ink2 },
  tabTextOn: { fontFamily: font.bold, color: colors.greenText },
  list: { minHeight: 150, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 9 },
  who: { flex: 1, minWidth: 0 },
  name: { fontFamily: font.medium, fontSize: 16, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  emoji: { fontSize: 24 },
  none: { fontFamily: font.regular, fontSize: 14, color: colors.muted, textAlign: 'center', padding: spacing.xl },
  too: { marginHorizontal: spacing.lg, marginTop: spacing.sm, height: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.greenSoft },
  tooText: { fontFamily: font.bold, fontSize: 15, color: colors.greenText },
});
