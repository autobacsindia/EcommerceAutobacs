/**
 * Chats: every DM, group and team space this person can read — the same list
 * as the web panel's chat sidebar — newest activity first, with unread badges.
 */
import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage } from '../../src/api';
import type { Channel } from '../../src/api/types';
import { ChannelRow } from '../../src/chat/ChannelRow';
import { useChannels } from '../../src/chat/hooks';
import { useMe } from '../../src/auth/session';
import { draftKey, useDrafts } from '../../src/lib/drafts';
import { filterChannels, sortChannels, type Filter } from '../../src/lib/channels';
import { colors, font, radius, spacing } from '../../src/theme';
import { ErrorState, Loading, Segmented, T } from '../../src/ui';


export default function Chats() {
  const q = useChannels();
  const me = useMe();
  const drafts = useDrafts();
  const [filter, setFilter] = useState<Filter>('all');
  const [term, setTerm] = useState('');
  const shown = useMemo(() => sortChannels(filterChannels(q.data ?? [], filter, term)), [q.data, filter, term]);

  if (q.isPending) return <Loading label="Loading chats…" />;
  if (q.isError && !q.data) {
    return (
      <View style={{ padding: spacing.lg }}>
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      </View>
    );
  }

  const open = (c: Channel) => router.push({ pathname: '/chat/[id]', params: { id: c.id } });

  return (
    <FlatList
      data={shown}
      keyExtractor={(c) => c.id}
      renderItem={({ item }) => {
        const d = drafts.get(draftKey(me.userId, item.id));
        return <ChannelRow c={item} onPress={open} draft={d ? d.text.trim() || (d.files.length ? 'Photo or file' : '') : undefined} />;
      }}
      extraData={drafts}
      ItemSeparatorComponent={() => <View style={styles.sep} />}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      ListHeaderComponent={
        <View style={styles.head}>
          <View style={styles.search}>
            <Ionicons name="search" size={16} color={colors.muted} />
            <TextInput
              value={term}
              onChangeText={setTerm}
              placeholder="Find a chat or person"
              placeholderTextColor={colors.muted}
              style={styles.searchInput}
              autoCorrect={false}
              accessibilityLabel="Find a chat"
            />
          </View>
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'unread', label: 'Unread' },
              { value: 'groups', label: 'Groups & teams' },
            ]}
          />
        </View>
      }
      ListEmptyComponent={
        <View style={{ padding: spacing.xl, alignItems: 'center' }}>
          <T kind="small">{filter === 'unread' ? 'All caught up — nothing unread.' : 'No chats match.'}</T>
        </View>
      }
      style={{ backgroundColor: colors.white }}
    />
  );
}

const styles = StyleSheet.create({
  head: { padding: spacing.md, gap: spacing.sm, backgroundColor: colors.bg, borderBottomWidth: 1, borderBottomColor: colors.line },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: radius.pill, paddingHorizontal: 14,
  },
  searchInput: { flex: 1, paddingVertical: 10, fontFamily: font.regular, fontSize: 15, color: colors.ink },
  sep: { height: 1, backgroundColor: colors.line, marginLeft: 76 },
});
