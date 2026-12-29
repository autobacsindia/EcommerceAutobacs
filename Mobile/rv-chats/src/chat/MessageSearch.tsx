/**
 * Search messages (GET /chat/search — the same search as the web panel): every
 * chat on the Search tab, or one chat from its menu. Waits until 2 letters and
 * a short pause before asking.
 */
import { useEffect, useMemo, useState } from 'react';
import { FlatList, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { Message } from '../api/types';
import { colors, font, radius, spacing } from '../theme';
import { ErrorState } from '../ui';
import { EmptyState } from '../ui/EmptyState';
import { RowsSkeleton } from '../ui/Skeleton';
import { usePeople } from './hooks';
import { ResultRow } from './ResultRow';
import { Pressable } from '../ui/selectable';
import { OwnDrag } from '../ui/TabPager';

const DEBOUNCE_MS = 350;

export function MessageSearch({ channelId, onOpen }: { channelId?: string; onOpen?: (m: Message) => void }) {
  const names = (usePeople().data ?? []).map((p) => p.name);
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const q = useInfiniteQuery({
    queryKey: ['search', channelId ?? 'all', term],
    queryFn: ({ pageParam }) => api.search(term, pageParam, channelId),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled: term.length >= 2,
    staleTime: 30_000,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.messages) ?? [], [q.data]);
  const what = channelId ? 'Search this chat' : 'Search all messages';

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={styles.head}>
        <OwnDrag>
        <View style={styles.box} collapsable={false}>
          <Ionicons name="search" size={16} color={colors.muted} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={what}
            placeholderTextColor={colors.muted}
            style={styles.input}
            autoCorrect={false}
            autoFocus={!!channelId}
            returnKeyType="search"
            accessibilityLabel={what}
          />
          {text ? (
            <Pressable onPress={() => setText('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        </OwnDrag>
      </View>
      {term.length < 2 ? (
        <EmptyState icon="search" title={channelId ? 'Search this chat' : 'Search every chat'} text="Type at least 2 letters — a word, a name or an order number." />
      ) : q.isPending ? (
        <RowsSkeleton rows={5} label="Searching" />
      ) : q.isError && !q.data ? (
        <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <ResultRow m={item} names={names} onPress={onOpen ? () => onOpen(item) : undefined} />}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={<EmptyState icon="file-tray-outline" title="No messages found" text={`Nothing matches “${term}”. Try another word or a name.`} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Same look as the search box on the Chats tab.
  head: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.sm, backgroundColor: colors.surface },
  box: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.page, borderRadius: radius.pill, paddingHorizontal: 14 },
  input: { flex: 1, paddingVertical: 10, fontFamily: font.regular, fontSize: 15, color: colors.ink },
});
