/**
 * Chats: every DM, group and team space this person can read — the same list
 * as the web panel's chat sidebar — pinned chats first, then newest activity,
 * with unread / @mention badges, online dots and live "typing…".
 * Long-press a chat to pin it (this phone only), mute it (everywhere — the
 * server's notify setting) or mark it read.
 */
import { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import type { Channel } from '../../src/api/types';
import { ChannelRow } from '../../src/chat/ChannelRow';
import { useChannels, useMute } from '../../src/chat/hooks';
import { selectionHaptic } from '../../src/chat/haptics';
import { showMenu } from '../../src/ui/menu';
import { isMuted } from '../../src/lib/mute';
import { useOnline } from '../../src/chat/presence';
import { useMe } from '../../src/auth/session';
import { draftKey, useDrafts } from '../../src/lib/drafts';
import { isArchived, MAX_PINNED, setArchived, togglePin, useArchived, usePinned } from '../../src/lib/chatPrefs';
import { dmPartnerId, filterChannels, filterCounts, sortChannels, sortUpdates, type Filter } from '../../src/lib/channels';
import { chatUnread, updatesUnread } from '../../src/lib/format';
import { typingLine, typingNames, useTypingAnywhere } from '../../src/live/typing';
import { keys } from '../../src/state/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { CHROME_FONT_SCALE, ErrorState } from '../../src/ui';
import { ChatListSkeleton } from '../../src/ui/Skeleton';
import { EmptyState } from '../../src/ui/EmptyState';
import { OwnDrag } from '../../src/ui/TabPager';
import { useLayout } from '../../src/ui/layout';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable, Text } from '../../src/ui/selectable';

export default function Chats() {
  const q = useChannels();
  const me = useMe();
  const drafts = useDrafts();
  const pinned = usePinned(me.userId);
  const archived = useArchived(me.userId);
  const [showArchived, setShowArchived] = useState(false);
  const online = useOnline();
  const layout = useLayout();
  const qc = useQueryClient();
  const pull = usePullRefresh(q.refetch);
  useTypingAnywhere();
  const [filter, setFilter] = useState<Filter>('all');
  const [term, setTerm] = useState('');
  const all = useMemo(() => q.data ?? [], [q.data]);
  const counts = useMemo(() => filterCounts(all), [all]);
  const updatesTab = filter === 'updates';
  // Archived chats sit behind one "Archived" row (a search still finds them).
  const archivedList = useMemo(() => all.filter((c) => isArchived(c, archived)), [all, archived]);
  const shown = useMemo(() => {
    const list = filterChannels(all, filter, term);
    if (filter === 'updates') return sortUpdates(list);
    const searching = !!term.trim();
    const visible = searching ? list : list.filter((c) => showArchived === isArchived(c, archived));
    return sortChannels(visible, pinned);
  }, [all, filter, term, pinned, archived, showArchived]);

  const open = useCallback(
    (c: Channel) => router.push({ pathname: '/chat/[id]', params: updatesTab ? { id: c.id, view: 'updates' } : { id: c.id } }),
    [updatesTab],
  );

  const mute = useMute();
  const rowMenu = useCallback(
    (c: Channel) => {
      selectionHaptic();
      const isPinned = pinned.includes(c.id);
      showMenu([
        {
          label: isPinned ? 'Unpin chat' : 'Pin chat to top',
          run: () => {
            if (togglePin(me.userId, c.id) === 'full') {
              Alert.alert('Pin limit reached', `You can pin up to ${MAX_PINNED} chats. Unpin one first.`);
            }
          },
        },
        { label: isMuted(c) ? 'Unmute notifications' : 'Mute notifications', run: () => mute(c) },
        ...(updatesTab ? [] : [{
          label: isArchived(c, archived) ? 'Unarchive chat' : 'Archive chat',
          run: () => setArchived(me.userId, c, !isArchived(c, archived)),
        }]),
        ...((updatesTab ? updatesUnread(c) : chatUnread(c)) > 0
          ? [{
              label: 'Mark as read',
              run: () =>
                void api
                  .markRead(c.id, c.lastMessageSeq, updatesTab ? 'updates' : 'chat')
                  .then(() => qc.invalidateQueries({ queryKey: keys.channels }))
                  .catch((e) => Alert.alert('Not marked read', errorMessage(e))),
            }]
          : []),
        { label: 'Chat info', run: () => router.push({ pathname: '/info/[id]', params: { id: c.id } }) },
      ]);
    },
    [pinned, archived, me.userId, qc, updatesTab, mute],
  );

  if (q.isPending) return <ChatListSkeleton />;
  if (q.isError && !q.data) {
    return (
      <View style={{ padding: spacing.lg }}>
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      </View>
    );
  }

  const chips: { value: Filter; label: string; count?: number }[] = [
    { value: 'all', label: 'All' },
    { value: 'unread', label: 'Unread', count: counts.unread },
    { value: 'spaces', label: 'Spaces', count: counts.spaces },
    { value: 'teams', label: 'Between teams', count: counts.teams },
    { value: 'updates', label: 'Order updates', count: counts.updates },
  ];

  return (
    <View style={styles.page}>
      <FlatList
        data={shown}
        keyExtractor={(c) => c.id}
        renderItem={({ item }) => {
          if (updatesTab) return <ChannelRow c={item} onPress={open} onLongPress={rowMenu} updates />;
          const d = drafts.get(draftKey(me.userId, item.id));
          const partner = dmPartnerId(item);
          const who = typingNames(item.id, null);
          return (
            <ChannelRow
              c={item}
              onPress={open}
              onLongPress={rowMenu}
              draft={d ? d.text.trim() || (d.files.length ? 'Photo or file' : d.orders?.length ? 'Order' : '') : undefined}
              pinned={pinned.includes(item.id)}
              online={!!partner && online.has(partner)}
              typing={who.length ? typingLine(who) : undefined}
            />
          );
        }}
        extraData={[drafts, pinned, online, updatesTab, archived]}
        ItemSeparatorComponent={Separator}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={14}
        windowSize={9}
        refreshControl={<RefreshControl {...pull} tintColor={colors.green} colors={[colors.green]} />}
        ListHeaderComponent={
          <View style={styles.head}>
            <OwnDrag>
            <View style={styles.search} collapsable={false}>
              <Ionicons name="search" size={17} color={colors.muted} />
              <TextInput
                value={term}
                onChangeText={setTerm}
                placeholder="Search chats and people"
                placeholderTextColor={colors.muted}
                style={styles.searchInput}
                autoCorrect={false}
                accessibilityLabel="Find a chat"
                maxFontSizeMultiplier={CHROME_FONT_SCALE}
              />
              {term ? (
                <Pressable onPress={() => setTerm('')} hitSlop={8} accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={18} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>
            </OwnDrag>
            <OwnDrag>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.chipsRow}
              contentContainerStyle={styles.chips}
            >
              {chips.map((c) => {
                const on = c.value === filter;
                return (
                  <Pressable
                    key={c.value}
                    onPress={() => {
                      if (c.value !== filter) selectionHaptic();
                      setFilter(c.value);
                    }}
                    style={[styles.chip, on && styles.chipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]} maxFontSizeMultiplier={CHROME_FONT_SCALE}>
                      {c.label}
                      {c.count ? <Text style={on ? styles.chipTextOn : styles.chipCount}>{`  ${c.count}`}</Text> : null}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            </OwnDrag>
            {filter === 'spaces' && !term.trim() ? (
              <Pressable onPress={() => router.push('/company-groups')} style={styles.archivedRow} accessibilityRole="button">
                <Ionicons name="business-outline" size={20} color={colors.greenText} />
                <Text style={styles.archivedText}>Company groups</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ) : null}
            {!updatesTab && !term.trim() && (archivedList.length || showArchived) ? (
              <Pressable
                onPress={() => setShowArchived((v) => !v)}
                style={styles.archivedRow}
                accessibilityRole="button"
                accessibilityLabel={showArchived ? 'Back to chats' : `Archived chats, ${archivedList.length}`}
              >
                <Ionicons name={showArchived ? 'arrow-back' : 'archive-outline'} size={20} color={colors.greenText} />
                <Text style={styles.archivedText}>{showArchived ? 'Back to chats' : 'Archived'}</Text>
                {!showArchived ? <Text style={styles.archivedCount}>{archivedList.length}</Text> : null}
              </Pressable>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          filter === 'unread' ? (
            <EmptyState icon="checkmark-done" title="All caught up" text="Nothing unread right now." />
          ) : filter === 'updates' && !term ? (
            <EmptyState icon="cube-outline" title="No order updates" text="Automatic order updates for your team (paid, shipped, refunds) show here." />
          ) : filter === 'teams' && !term ? (
            <EmptyState icon="swap-horizontal" title="No chats between teams" text="Chats between your team and another team show here." />
          ) : filter === 'spaces' && !term ? (
            <EmptyState icon="people" title="No spaces yet" text="Team spaces and group chats show here." action={{ label: 'New chat', onPress: () => router.push('/new') }} />
          ) : term ? (
            <EmptyState icon="search" title="No chats match" text={`No chat or person called “${term}”. Start a new chat to find anyone on the team.`} action={{ label: 'New chat', onPress: () => router.push('/new') }} />
          ) : (
            <EmptyState icon="chatbubbles-outline" title="No chats yet" text="Start a chat with anyone on the team." action={{ label: 'New chat', onPress: () => router.push('/new') }} />
          )
        }
        style={styles.list}
        contentContainerStyle={layout.tablet ? { width: layout.columnWidth, alignSelf: 'center' } : undefined}
      />
    </View>
  );
}

function Separator() {
  return <View style={styles.sep} />;
}

const styles = StyleSheet.create({
  archivedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 8 },
  archivedText: { flex: 1, fontFamily: font.bold, fontSize: 15, color: colors.ink },
  archivedCount: { fontFamily: font.bold, fontSize: 13, color: colors.greenText },
  page: { flex: 1, backgroundColor: colors.surface },
  list: { backgroundColor: colors.surface },
  head: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.sm, gap: spacing.sm, backgroundColor: colors.surface },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.page,
    borderRadius: radius.pill, paddingHorizontal: 14,
  },
  searchInput: { flex: 1, paddingVertical: 10, fontFamily: font.regular, fontSize: 15, color: colors.ink },
  // Edge to edge, so the chips slide off the side of the screen instead of being cut short of it.
  chipsRow: { marginHorizontal: -spacing.lg },
  chips: { gap: spacing.sm, paddingVertical: 2, paddingHorizontal: spacing.lg },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.page },
  chipOn: { backgroundColor: colors.greenSoft },
  chipText: { fontFamily: font.medium, fontSize: 13.5, color: colors.ink2 },
  chipTextOn: { color: colors.greenText, fontFamily: font.bold },
  chipCount: { color: colors.muted },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 84 },
});
