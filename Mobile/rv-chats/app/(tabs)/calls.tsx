/**
 * Calls: my voice and video calls, newest first (GET /chat/calls, cursor
 * pages), WhatsApp-style — missed calls in red, an arrow for in / out, the
 * length of the call, and a button to call back the same way. Tap a line to
 * open the chat with that person.
 */
import { useCallback, useMemo } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage } from '../../src/api';
import type { CallHistoryItem } from '../../src/api/types';
import { useCalls } from '../../src/calls/CallProvider';
import { useMe } from '../../src/auth/session';
import { useCallHistory } from '../../src/chat/hooks';
import { markCallsSeen } from '../../src/lib/chatPrefs';
import { callLine, mergeCallPages } from '../../src/lib/callHistory';
import { listTime } from '../../src/lib/format';
import { colors, font, spacing } from '../../src/theme';
import { ErrorState, Loading } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';
import { useLayout } from '../../src/ui/layout';

export default function Calls() {
  const calls = useCalls();
  const layout = useLayout();
  const me = useMe();
  const q = useCallHistory();
  const rows = useMemo(() => mergeCallPages(q.data?.pages ?? []), [q.data]);
  // On screen = every missed call shown is seen: the tab's badge clears. The newest
  // call's own time (the server clock), so a phone with a wrong clock cannot hide new ones.
  const newest = rows[0]?.at;
  useFocusEffect(
    useCallback(() => {
      if (newest) markCallsSeen(me.userId, newest);
    }, [newest, me.userId]),
  );

  const callBack = useCallback((c: CallHistoryItem) => void calls?.start(c.channelId, c.media), [calls]);
  const busy = !!calls?.busy;

  if (q.isPending) return <Loading label="Loading calls…" />;
  if (q.isError && !q.data) {
    return (
      <View style={{ padding: spacing.lg }}>
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      </View>
    );
  }

  return (
    <FlatList
      data={rows}
      keyExtractor={(c) => c.id}
      renderItem={({ item }) => <CallRow c={item} onCallBack={callBack} busy={busy} />}
      ItemSeparatorComponent={Separator}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      onEndReachedThreshold={0.4}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      ListHeaderComponent={rows.length ? <Text style={styles.section}>Recent</Text> : undefined}
      ListFooterComponent={q.isFetchingNextPage ? <Text style={styles.more}>Loading older calls…</Text> : undefined}
      ListEmptyComponent={
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Ionicons name="call-outline" size={30} color={colors.green} />
          </View>
          <Text style={styles.emptyTitle}>No calls yet</Text>
          <Text style={styles.emptyText}>Open a chat with someone and tap the phone or camera at the top to call them.</Text>
        </View>
      }
      style={styles.list}
      contentContainerStyle={layout.tablet ? { width: layout.columnWidth, alignSelf: 'center' } : undefined}
    />
  );
}

function CallRow({ c, onCallBack, busy }: { c: CallHistoryItem; onCallBack: (c: CallHistoryItem) => void; busy: boolean }) {
  const line = callLine(c);
  const name = c.peer?.name || 'Former colleague';
  return (
    // Two side-by-side buttons (never one inside the other, which screen readers merge into one).
    <View style={styles.row}>
      <Pressable
        onPress={() => router.push({ pathname: '/chat/[id]', params: { id: c.channelId } })}
        style={({ pressed }) => [styles.body, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${line.label}, ${listTime(c.at)}${line.duration ? `, ${line.duration}` : ''}. Opens the chat`}
      >
        <Avatar name={name} url={c.peer?.avatarUrl} size={50} />
        <View style={styles.mid}>
          <Text style={[styles.name, line.missed && { color: colors.bad }]} numberOfLines={1}>{name}</Text>
          <View style={styles.sub}>
            <Ionicons
              name={line.arrow}
              size={14}
              color={line.missed ? colors.bad : colors.green}
              style={{ transform: [{ rotate: line.arrow === 'arrow-down' ? '-45deg' : '45deg' }] }}
            />
            <Text style={styles.subText} numberOfLines={1}>
              {listTime(c.at)}
              {line.duration ? ` · ${line.duration}` : ` · ${line.label}`}
            </Text>
          </View>
        </View>
      </Pressable>
      <Pressable
        onPress={() => onCallBack(c)}
        disabled={busy}
        hitSlop={8}
        style={({ pressed }) => [styles.callBtn, pressed && { backgroundColor: colors.greenSoft }, busy && { opacity: 0.4 }]}
        accessibilityRole="button"
        accessibilityLabel={`${c.media === 'video' ? 'Video' : 'Voice'} call ${name}`}
      >
        <Ionicons name={c.media === 'video' ? 'videocam-outline' : 'call-outline'} size={22} color={colors.green} />
      </Pressable>
    </View>
  );
}

function Separator() {
  return <View style={styles.sep} />;
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.white },
  section: { fontFamily: font.bold, fontSize: 13, color: colors.muted, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  more: { textAlign: 'center', padding: spacing.md, fontFamily: font.regular, fontSize: 13, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: spacing.md, backgroundColor: colors.white },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.sm, paddingVertical: 10 },
  pressed: { backgroundColor: colors.page },
  mid: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontFamily: font.medium, fontSize: 16.5, color: colors.ink },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  subText: { flexShrink: 1, fontFamily: font.regular, fontSize: 13.5, color: colors.muted, fontVariant: ['tabular-nums'] },
  callBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 82 },
  empty: { alignItems: 'center', padding: spacing.xxl, gap: spacing.sm },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontFamily: font.heading, fontSize: 16, color: colors.ink },
  emptyText: { fontFamily: font.regular, fontSize: 14, color: colors.muted, textAlign: 'center' },
});
