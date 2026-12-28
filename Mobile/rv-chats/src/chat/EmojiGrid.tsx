/**
 * The full emoji picker: recently used, groups, and search ("cake", "thanks").
 * Used for reactions and for adding an emoji to a message.
 */
import { useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EMOJI_GROUPS, searchEmoji } from '../lib/emoji';
import { addRecentEmoji, useRecentEmoji } from '../lib/chatPrefs';
import { colors, font, radius, spacing } from '../theme';
import { Pressable, Text } from '../ui/selectable';

const COLS = 8;
const RECENT = 'Recent';

export function EmojiGrid({ onPick, height = 300 }: { onPick: (emoji: string) => void; height?: number }) {
  const recent = useRecentEmoji();
  const [group, setGroup] = useState<string>(() => (recent.length ? RECENT : EMOJI_GROUPS[0].name));
  const [term, setTerm] = useState('');
  const list = useMemo(() => {
    if (term.trim()) return searchEmoji(term);
    if (group === RECENT) return recent;
    return (EMOJI_GROUPS.find((g) => g.name === group) ?? EMOJI_GROUPS[0]).items.map(([e]) => e);
  }, [term, group, recent]);
  return (
    <View>
      <View style={styles.search}>
        <Ionicons name="search" size={16} color={colors.muted} />
        <TextInput
          value={term}
          onChangeText={setTerm}
          placeholder="Search emoji"
          placeholderTextColor={colors.muted}
          style={styles.input}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="Search emoji"
        />
        {term ? (
          <Pressable onPress={() => setTerm('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={17} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {term.trim() ? null : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabsBar} contentContainerStyle={styles.tabs} keyboardShouldPersistTaps="handled">
          {[...(recent.length ? [{ name: RECENT, icon: '🕘' }] : []), ...EMOJI_GROUPS].map((g) => (
            <Pressable
              key={g.name}
              onPress={() => setGroup(g.name)}
              style={[styles.tab, group === g.name && styles.tabOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: group === g.name }}
              accessibilityLabel={g.name}
            >
              <Text style={styles.tabIcon}>{g.icon}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      <FlatList
        key={term.trim() ? 'search' : group}
        data={list}
        numColumns={COLS}
        style={{ height }}
        keyExtractor={(e) => e}
        keyboardShouldPersistTaps="always"
        initialNumToRender={48}
        contentContainerStyle={{ paddingHorizontal: spacing.sm }}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => {
              addRecentEmoji(item);
              onPick(item);
            }}
            style={({ pressed }) => [styles.cell, pressed && styles.cellOn]}
            accessibilityRole="button"
            accessibilityLabel={item}
          >
            <Text style={styles.emoji}>{item}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.none}>No emoji called “{term.trim()}”.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: spacing.md, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.page },
  input: { flex: 1, paddingVertical: 8, fontFamily: font.regular, fontSize: 15, color: colors.ink },
  tabsBar: { flexGrow: 0 },
  tabs: { gap: 2, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  tab: { width: 40, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: colors.greenSoft },
  tabIcon: { fontSize: 19 },
  cell: { width: `${100 / COLS}%`, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  cellOn: { backgroundColor: colors.greenSoft },
  emoji: { fontSize: 27 },
  none: { fontFamily: font.regular, fontSize: 14, color: colors.muted, textAlign: 'center', padding: spacing.xl },
});
