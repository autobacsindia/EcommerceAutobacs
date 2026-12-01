/**
 * Notifications: the staff panel's Inbox (/staff/tasks/inbox) — tasks given to
 * you, comments and mentions, due dates. Tapping a line marks it read on the
 * server and opens its task. "Mark all read" sends the newest id shown, so a
 * line that arrives meanwhile stays unread.
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, workApi, type InboxItem } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { INBOX_KEY, SUMMARY_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Li, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';

const KIND_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  assigned: 'person-add-outline',
  comment: 'chatbubble-ellipses-outline',
  mention: 'at-outline',
  due: 'alarm-outline',
  status: 'swap-horizontal-outline',
};

function Line({ i, last, onOpen }: { i: InboxItem; last: boolean; onOpen: (i: InboxItem) => void }) {
  const about = i.task ? `${i.task.code} ${i.task.title}` : i.project?.name ?? '';
  return (
    <Pressable onPress={() => onOpen(i)} accessibilityRole="button" accessibilityLabel={`${i.read ? '' : 'Unread. '}${i.by?.name ?? ''} ${i.text} ${about}`}>
      <Li last={last}>
        <View style={{ width: 8, alignSelf: 'stretch', alignItems: 'center', paddingTop: 8 }}>
          {!i.read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green }} /> : null}
        </View>
        <Ionicons name={KIND_ICON[i.kind] ?? 'notifications-outline'} size={20} color={i.read ? colors.muted : colors.green} />
        <View style={{ flex: 1, gap: 2 }}>
          <T kind={i.read ? 'body' : 'bodyBold'} numberOfLines={2}>
            {i.by?.name ? `${i.by.name} ` : ''}{i.text}
          </T>
          <T kind="small" numberOfLines={1}>{about}</T>
          <T kind="caption">{formatWhen(i.at)}</T>
        </View>
      </Li>
    </Pressable>
  );
}

export default function Inbox() {
  const qc = useQueryClient();
  const [unread, setUnread] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...INBOX_KEY, unread],
    queryFn: ({ pageParam }) => workApi.inbox({ unread, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: INBOX_KEY }), qc.invalidateQueries({ queryKey: SUMMARY_KEY })]);

  const readAll = useMutation({
    mutationFn: (upTo: string) => workApi.inboxReadAll(upTo),
    onSettled: refresh,
  });

  async function open(i: InboxItem) {
    if (!i.read) {
      // Best effort: opening the task matters more than the dot.
      workApi.inboxRead(i.id).then(refresh).catch(() => undefined);
    }
    if (i.canOpen && i.task) router.push({ pathname: '/tasks/[id]', params: { id: i.task.id } });
  }

  const unreadCount = query.data?.pages[0]?.unread ?? 0;
  const newest = query.data?.pages[0]?.items[0]?.id;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await refresh(); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Notifications' }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Segmented value={unread ? 'unread' : 'all'} onChange={(v) => setUnread(v === 'unread')} options={[{ value: 'all', label: 'All' }, { value: 'unread', label: unreadCount ? `Unread (${unreadCount})` : 'Unread' }]} />
        </View>
      </View>
      {unreadCount > 0 && newest ? (
        <Button label="Mark all read" icon="checkmark-done-outline" variant="ghost" loading={readAll.isPending} onPress={() => readAll.mutate(newest)} />
      ) : null}
      {readAll.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(readAll.error)}</T> : null}
      <PagedList
        query={query}
        what="Notifications"
        rowsOf={(p) => p.items}
        empty={<Empty icon="notifications-off-outline" title={unread ? 'Nothing unread' : 'No notifications yet'} hint="Task updates and mentions show here." />}
        render={(rows) => (
          <Card style={{ paddingVertical: 4 }}>
            {rows.map((i, n) => <Line key={i.id} i={i} last={n === rows.length - 1} onOpen={open} />)}
          </Card>
        )}
      />
    </Screen>
  );
}
