/** Comments given to me to act on, across tasks: open the task, or mark one resolved. */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, tasksApi } from '../api';
import type { AssignedComment } from '../api/tasks';
import { formatWhen } from '../lib/dates';
import { loaded } from '../lib/queryState';
import { richTextToPlain } from '../lib/richText';
import { spacing } from '../theme';
import { Button, Card, ErrorState, Segmented, T } from '../ui';
import { ListSkeleton } from '../ui/kit';
import { Illustrated } from '../ui/premium';
import { showToast } from '../ui/toast';
import { SUMMARY_KEY } from '../work/keys';
import { ASSIGNED_COMMENTS_KEY, commentsKey } from './keys';

export function AssignedComments() {
  const qc = useQueryClient();
  const [state, setState] = useState<'open' | 'resolved'>('open');
  const q = useInfiniteQuery({
    queryKey: [...ASSIGNED_COMMENTS_KEY, state],
    queryFn: ({ pageParam }) => tasksApi.assignedComments(state, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.nextBefore,
  });
  const resolve = useMutation({
    mutationFn: (c: AssignedComment) => tasksApi.resolveComment(c.task.id, c.id, !c.resolvedAt),
    meta: { haptic: true },
    onSuccess: (_r, c) => Promise.all([
      qc.invalidateQueries({ queryKey: ASSIGNED_COMMENTS_KEY }), qc.invalidateQueries({ queryKey: SUMMARY_KEY }), qc.invalidateQueries({ queryKey: commentsKey(c.task.id) }),
    ]),
    onError: (e) => { showToast({ text: errorMessage(e), tone: 'bad' }); void q.refetch(); },
  });
  const v = loaded(q);
  const rows = v.kind === 'ready' ? v.data.pages.flatMap((p) => p.comments) : [];
  return (
    <>
      <Segmented value={state} onChange={setState} options={[{ value: 'open', label: 'To do' }, { value: 'resolved', label: 'Resolved' }]} />
      {v.kind === 'loading' ? <ListSkeleton /> : v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : rows.length ? rows.map((c) => (
        <Card key={c.id} style={{ gap: spacing.sm }}>
          <T kind="caption">{`${c.task.code} ${c.task.title}`}</T>
          <T numberOfLines={6}>{richTextToPlain(c.text) || 'A file'}</T>
          <T kind="caption">{`${c.by?.name || 'Someone'} · given by ${c.assignedBy || 'someone'} · ${formatWhen(c.at)}`}</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {c.canOpen ? <Button label="Open task" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: c.task.id } })} /> : null}
            <Button label={c.resolvedAt ? 'Reopen' : 'Resolve'} variant={c.resolvedAt ? 'outline' : 'primary'} style={{ flex: 1 }} disabled={resolve.isPending} loading={resolve.isPending && resolve.variables?.id === c.id} onPress={() => resolve.mutate(c)} />
          </View>
        </Card>
      )) : <Card style={{ padding: 0 }}><Illustrated icon="chatbubble-ellipses-outline" title={state === 'open' ? 'No comments to act on' : 'Nothing resolved yet'} hint="A comment someone gives to you shows up here." /></Card>}
      {q.hasNextPage ? <Button label="Show more" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
    </>
  );
}
