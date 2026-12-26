/**
 * Website errors (GET /client-errors) — the developer team and the admin, same
 * as RV web: problems customers hit on the website, how often, where. Mark one
 * fixed (or open again) with a note — PATCH /client-errors/:id/status, only when
 * the server says this person may (canResolve).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, queuesApi, type SiteError } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { SITE_ERRORS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Field, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';

function ErrorCard({ e, canResolve }: { e: SiteError; canResolve: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const next = e.status === 'resolved' ? 'open' : 'resolved';
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => queuesApi.setSiteError(e._id, next, note),
    onSettled: () => qc.invalidateQueries({ queryKey: SITE_ERRORS_KEY }),
    onSuccess: () => { setOpen(false); setNote(''); },
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold" numberOfLines={3}>{e.message}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={`${e.feature}${e.step ? ` · ${e.step}` : ''}`} tone="info" />
        <Chip label={`${e.count}×`} tone={e.count > 10 ? 'bad' : 'grey'} />
        <T kind="caption">last {formatWhen(e.lastSeenAt)}</T>
      </View>
      {e.path ? <T kind="caption" numberOfLines={1}>{e.path}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {canResolve ? (
        open ? (
          <View style={{ gap: spacing.sm }}>
            <Field label={next === 'resolved' ? 'What fixed it? (for example the pull request number)' : 'Why open it again? (optional)'} value={note} onChangeText={setNote} multiline maxLength={500} />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Back" onPress={() => setOpen(false)} style={{ flex: 1 }} disabled={save.isPending} />
              <Button label={next === 'resolved' ? 'Mark fixed' : 'Open again'} variant="primary" onPress={() => save.mutate()} loading={save.isPending} disabled={next === 'resolved' && !note.trim()} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <Button label={next === 'resolved' ? 'Mark fixed' : 'Open again'} icon={next === 'resolved' ? 'checkmark-done-outline' : 'refresh'} onPress={() => setOpen(true)} />
        )
      ) : null}
    </Card>
  );
}

export default function SiteErrors() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...SITE_ERRORS_KEY, status],
    queryFn: ({ pageParam }) => queuesApi.siteErrors(status, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const canResolve = !!query.data?.pages[0]?.canResolve;
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: SITE_ERRORS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Website errors' }} />
      <Segmented value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Fixed' }]} />
      <PagedList
        query={query}
        what="Website errors"
        rowsOf={(p) => p.errors}
        empty={<Empty icon="bug-outline" title={status === 'open' ? 'No open errors' : 'Nothing fixed yet'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((e) => <ErrorCard key={e._id} e={e} canResolve={canResolve} />)}</View>}
      />
    </Screen>
  );
}
