/**
 * Notification centre (/staff/workspace/notifications): every notification this
 * person got — tasks, mentions, comments, due dates, approvals, order
 * follow-ups and the hot soup summary — newest first, Today / Earlier.
 *
 *   tap         marks it read on the server (and the panel's Inbox line) and opens it
 *               (a line with no screen of its own opens in full here instead)
 *   long press  read ↔ unread
 *   Mark all    sends the newest id shown, so one arriving meanwhile stays unread
 *   ⚙          per-group mute settings
 * Read state is the server's: a line changes after the server answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, notifyApi, type Notice } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatTime, formatWhen, istDate } from '../src/lib/dates';
import { NOTICES_KEY, unreadLabel } from '../src/push/keys';
import { NoticeSheet } from '../src/push/NoticeSheet';
import { FALLBACK, routeFor } from '../src/push/routes';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Screen, Segmented, T, type IconName } from '../src/ui';
import { PagedList } from '../src/ui/kit';
import { Avatar, Illustrated, PressScale, SectionTitle } from '../src/ui/premium';
import { showToast } from '../src/ui/toast';
import { Pressable } from '../src/ui/selectable';

const GROUP_LOOK: Record<string, { icon: IconName; fg: string; bg: string }> = {
  assigned: { icon: 'person-add', fg: colors.green, bg: colors.greenSoft },
  mentions: { icon: 'at', fg: colors.info, bg: colors.infoSoft },
  comments: { icon: 'chatbubble-ellipses', fg: colors.info, bg: colors.infoSoft },
  updates: { icon: 'swap-horizontal', fg: colors.muted, bg: colors.bg },
  due: { icon: 'alarm', fg: colors.bad, bg: colors.badSoft },
  approvals: { icon: 'calendar', fg: colors.warn, bg: colors.warnSoft },
  followups: { icon: 'cube', fg: colors.warn, bg: colors.warnSoft },
  soup: { icon: 'flame', fg: colors.bad, bg: colors.badSoft },
  leads: { icon: 'call', fg: colors.green, bg: colors.greenSoft },
  calendar: { icon: 'calendar', fg: colors.info, bg: colors.infoSoft },
  releases: { icon: 'cloud-upload', fg: colors.warn, bg: colors.warnSoft },
};

function Line({ n, last, onOpen, onToggle }: { n: Notice; last: boolean; onOpen: (n: Notice) => void; onToggle: (n: Notice) => void }) {
  const look = GROUP_LOOK[n.group] ?? GROUP_LOOK.updates;
  const today = istDate(new Date(n.at)) === istDate();
  return (
    <PressScale
      onPress={() => onOpen(n)}
      onLongPress={() => onToggle(n)}
      accessibilityLabel={`${n.read ? '' : 'Unread. '}${n.title}. ${n.body}`}
      style={{
        flexDirection: 'row', gap: 12, paddingVertical: 12, paddingHorizontal: 12,
        backgroundColor: n.read ? colors.card : colors.unread,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line,
      }}
    >
      <View>
        {n.by ? <Avatar name={n.by} size={38} /> : (
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: look.bg, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={look.icon} size={18} color={look.fg} />
          </View>
        )}
        {n.by ? (
          <View style={{ position: 'absolute', right: -3, bottom: -3, width: 18, height: 18, borderRadius: 9, backgroundColor: look.bg, borderWidth: 2, borderColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={look.icon} size={9} color={look.fg} />
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T kind={n.read ? 'body' : 'bodyBold'} numberOfLines={2}>{n.title}</T>
        {n.body ? <T kind="small" numberOfLines={2}>{n.body}</T> : null}
        <T kind="caption">{today ? formatTime(n.at) : formatWhen(n.at)}</T>
      </View>
      {!n.read ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.green, marginTop: 6 }} /> : null}
    </PressScale>
  );
}

export default function Inbox() {
  const qc = useQueryClient();
  const access = useAccess();
  const [unread, setUnread] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reading, setReading] = useState<Notice | null>(null);
  const query = useInfiniteQuery({
    queryKey: [...NOTICES_KEY, 'list', unread],
    queryFn: ({ pageParam }) => notifyApi.list({ unread, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: NOTICES_KEY });

  const readAll = useMutation({
    mutationFn: (upTo: string) => notifyApi.readAll(upTo),
    meta: { haptic: true },
    onSuccess: () => showToast({ text: 'All caught up', icon: 'checkmark-done-circle' }),
    onSettled: refresh,
  });
  const toggle = useMutation({
    mutationFn: (n: Notice) => notifyApi.setRead(n.id, !n.read),
    onSuccess: (_r, n) => showToast({ text: n.read ? 'Marked unread' : 'Marked read', icon: 'mail-unread-outline' }),
    onError: (e) => showToast({ text: errorMessage(e), tone: 'bad' }),
    onSettled: refresh,
  });

  function open(n: Notice) {
    // Best effort: opening the work matters more than the dot.
    if (!n.read) notifyApi.setRead(n.id, true).then(refresh, () => undefined);
    const to = routeFor(n.path, access);
    if (to === FALLBACK) setReading(n);
    else router.push(to as never);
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
      <Stack.Screen
        options={{
          title: 'Notifications',
          headerRight: () => (
            <Pressable onPress={() => router.push('/notification-settings')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Notification settings">
              <Ionicons name="settings-outline" size={21} color={colors.ink} />
            </Pressable>
          ),
        }}
      />
      <Segmented
        value={unread ? 'unread' : 'all'}
        onChange={(v) => setUnread(v === 'unread')}
        options={[{ value: 'all', label: 'All' }, { value: 'unread', label: unreadCount ? `Unread (${unreadLabel(unreadCount)})` : 'Unread' }]}
      />
      {unreadCount > 0 && newest ? (
        <Button label="Mark all read" icon="checkmark-done-outline" variant="ghost" loading={readAll.isPending} onPress={() => readAll.mutate(newest)} />
      ) : null}
      {readAll.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(readAll.error)}</T> : null}
      <NoticeSheet notice={reading} onClose={() => setReading(null)} />
      <PagedList
        query={query}
        what="Notifications"
        rowsOf={(p) => p.items}
        empty={(
          <Card style={{ padding: 0 }}>
            <Illustrated
              icon={unread ? 'checkmark-done' : 'notifications-outline'}
              tone={unread ? 'done' : 'calm'}
              title={unread ? 'You’re all caught up' : 'No notifications yet'}
              hint="New tasks, mentions, due dates and follow-ups show here — and on your lock screen."
            />
          </Card>
        )}
        render={(rows) => {
          const today = istDate();
          const groups = [
            { title: 'Today', rows: rows.filter((n) => istDate(new Date(n.at)) === today) },
            { title: 'Earlier', rows: rows.filter((n) => istDate(new Date(n.at)) !== today) },
          ].filter((g) => g.rows.length);
          return (
            <View style={{ gap: spacing.md }}>
              {groups.map((g) => (
                <View key={g.title} style={{ gap: spacing.sm }}>
                  <SectionTitle title={g.title} />
                  <View style={{ borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', backgroundColor: colors.card }}>
                    {g.rows.map((n, i) => <Line key={n.id} n={n} last={i === g.rows.length - 1} onOpen={open} onToggle={(x) => toggle.mutate(x)} />)}
                  </View>
                </View>
              ))}
              <T kind="caption" style={{ textAlign: 'center' }}>Press and hold a line to mark it read or unread.</T>
            </View>
          );
        }}
      />
    </Screen>
  );
}
