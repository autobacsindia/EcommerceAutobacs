/** Deleted groups (company admin): bring one back with its people, messages and files. The same list as the website. */
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import type { DeletedGroup } from '../src/api/types';
import { deletedGroupLine } from '../src/lib/channels';
import { keys } from '../src/state/keys';
import { Button, Card, ErrorState, Li, Loading, Screen, T } from '../src/ui';

export default function DeletedGroups() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.deletedGroups, queryFn: () => api.deletedGroups(), staleTime: 0 });
  const [busy, setBusy] = useState<string | null>(null);

  const restore = async (g: DeletedGroup) => {
    if (busy) return;
    setBusy(g.id);
    try {
      const channel = await api.restoreGroup(g.id);
      await Promise.all([keys.channels, keys.deletedGroups].map((queryKey) => qc.invalidateQueries({ queryKey })));
      router.replace({ pathname: '/chat/[id]', params: { id: channel.id } });
    } catch (e) {
      Alert.alert('Not restored', errorMessage(e));
      // Someone else may have restored it already.
      void qc.invalidateQueries({ queryKey: keys.deletedGroups });
      setBusy(null);
    }
  };

  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const groups = q.data ?? [];
  return (
    <Screen>
      <T kind="small">Restore brings a group back with its people, messages and files.</T>
      <Card>
        {groups.length ? null : <T>No deleted groups.</T>}
        {groups.map((g, i) => (
          <Li key={g.id} last={i === groups.length - 1}>
            <View style={{ flex: 1 }}>
              <T kind="h2">{g.name}</T>
              <T kind="small">{deletedGroupLine(g)}</T>
            </View>
            <Button label="Restore" loading={busy === g.id} disabled={!!busy} onPress={() => void restore(g)} />
          </Li>
        ))}
      </Card>
    </Screen>
  );
}
