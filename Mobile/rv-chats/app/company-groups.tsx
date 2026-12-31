/**
 * Company groups: every group open to everyone at work, whatever their team.
 * Joining puts it in my chat list; some ask first (the server decides which).
 */
import { useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import type { Channel, CompanyGroup } from '../src/api/types';
import { channelIcon } from '../src/chat/ChannelRow';
import { useChannels } from '../src/chat/hooks';
import { keys } from '../src/state/keys';
import { colors, font, spacing } from '../src/theme';
import { Button, ErrorState, Loading, T } from '../src/ui';
import { Avatar } from '../src/ui/chat';
import { Text } from '../src/ui/selectable';
import { usePullRefresh } from '../src/ui/usePullRefresh';

export default function CompanyGroups() {
  const channels = useChannels().data;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.companyGroups, queryFn: api.companyGroups, staleTime: 0 });
  const pull = usePullRefresh(q.refetch);
  const [busy, setBusy] = useState<string | null>(null);

  const open = async (id: string) => {
    await qc.invalidateQueries({ queryKey: keys.channels });
    router.dismiss();
    router.push({ pathname: '/chat/[id]', params: { id } });
  };
  const act = async (g: CompanyGroup) => {
    if (busy) return;
    setBusy(g.id);
    try {
      const { state } = g.state === 'asked' ? await api.undoJoin(g.id) : await api.joinGroup(g.id);
      if (state === 'in') await open(g.id);
    } catch (e) {
      Alert.alert('That did not work', errorMessage(e));
    } finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: keys.companyGroups });
    }
  };

  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) {
    return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  }
  return (
    <FlatList
      style={{ flex: 1, backgroundColor: colors.surface }}
      data={q.data}
      keyExtractor={(g) => g.id}
      refreshControl={<RefreshControl {...pull} tintColor={colors.green} colors={[colors.green]} />}
      ListHeaderComponent={<T kind="small" style={styles.note}>Groups anyone at work can find, whatever team they are in. A group you join appears in your chat list.</T>}
      ListEmptyComponent={<T kind="small" style={styles.note}>No group is open to everyone yet. A group admin can open one in Chat info, under Joining.</T>}
      renderItem={({ item: g }) => {
        // Already in my list (the admin reads every group): nothing to join.
        const mine = g.state === 'in' || !!channels?.some((c) => c.id === g.id);
        const label = mine ? 'Open' : g.state === 'asked' ? 'Asked · Undo' : g.whoJoins === 'open' ? 'Join' : 'Ask to join';
        return (
          <View style={styles.row}>
            <Avatar name={g.name} icon={channelIcon({ ...g, kind: 'space', team: null } as unknown as Channel)} size={42} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{g.name}</Text>
              {g.description ? <Text style={styles.sub} numberOfLines={2}>{g.description}</Text> : null}
              <Text style={styles.sub}>{g.memberCount === 1 ? '1 person' : `${g.memberCount} people`}</Text>
            </View>
            <Button
              label={label}
              variant={!mine && g.state === 'out' ? 'primary' : undefined}
              loading={busy === g.id}
              disabled={!!busy}
              onPress={() => void (mine ? open(g.id) : act(g))}
            />
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  note: { padding: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10 },
  name: { fontFamily: font.medium, fontSize: 15.5, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
});
