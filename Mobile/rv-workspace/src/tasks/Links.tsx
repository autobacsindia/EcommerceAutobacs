/**
 * Tasks linked to this one: what it waits for, what waits for it, and related
 * ones. A task you may not open is only counted, never named (the server).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, taskToolsApi, type Task } from '../api';
import type { LinkKind, LinkRow, TaskLinks } from '../api/taskTools';
import { colors, spacing } from '../theme';
import { Button, Card, Segmented, T } from '../ui';
import { SearchBar, SectionTitle } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { useDebounced } from './DetailsFields';
import { linksKey } from './keys';
import { useRefreshTask } from './useRefreshTask';

export const useLinks = (taskId: string) => useQuery({ queryKey: linksKey(taskId), queryFn: () => taskToolsApi.links(taskId), retry: 0 });

/** How many unfinished tasks it waits for (ones you can't see included). */
export const waitingCount = (l: TaskLinks): number => l.waitingOn.filter((r) => r.task.bucket === 'open').length + l.hiddenWaiting;

export function Links({ t }: { t: Task }) {
  const qc = useQueryClient();
  const refresh = useRefreshTask();
  const q = useLinks(t.id);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<LinkKind>('waiting_on');
  const [text, setText] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const term = useDebounced(text.trim());
  const found = useQuery({ queryKey: [...linksKey(t.id), 'options', term], queryFn: () => taskToolsApi.linkOptions(t.id, term), enabled: adding, staleTime: 15_000 });
  const run = useMutation({
    mutationFn: ({ fn }: { fn: () => Promise<void>; other: string }) => fn(),
    meta: { haptic: true },
    onSuccess: async (_r, { other }) => {
      setError(''); setAdding(false); setText(''); setAsking(null);
      await Promise.all([qc.invalidateQueries({ queryKey: linksKey(t.id) }), qc.invalidateQueries({ queryKey: linksKey(other) }), refresh()]);
    },
    onError: (e) => { setError(errorMessage(e)); void q.refetch(); },
  });
  const l = q.data;
  if (!l) return null;
  const any = l.waitingOn.length + l.blocking.length + l.related.length + l.hidden;
  if (!any && !l.canAdd) return null;
  const group = (title: string, rows: LinkRow[]) => (rows.length ? (
    <View key={title} style={{ gap: 2 }}>
      <T kind="label">{title}</T>
      {rows.map((r) => (
        <View key={r.linkId}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: r.task.id } })} accessibilityRole="button" style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}>
              <T numberOfLines={2}>{r.task.title}</T>
              <T kind="caption">{`${r.task.code} · ${r.task.statusLabel}`}</T>
            </Pressable>
            {r.canRemove ? (
              <Pressable onPress={() => setAsking(asking === r.linkId ? null : r.linkId)} disabled={run.isPending} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove the link to ${r.task.code}`}>
                <Ionicons name="close-circle-outline" size={22} color={colors.muted} />
              </Pressable>
            ) : null}
          </View>
          {asking === r.linkId ? <Button label="Remove this link" variant="danger" loading={run.isPending} onPress={() => run.mutate({ fn: () => taskToolsApi.removeLink(t.id, r.linkId), other: r.task.id })} /> : null}
        </View>
      ))}
    </View>
  ) : null);
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Linked tasks" count={any || undefined} />
      <Card style={{ gap: spacing.md }}>
        {group('Waiting on', l.waitingOn)}
        {group('Blocking', l.blocking)}
        {group('Related', l.related)}
        {l.hidden ? <T kind="small">{`${l.hidden} more ${l.hidden === 1 ? 'is' : 'are'} linked that you can't open.`}</T> : null}
        {l.canAdd ? adding ? (
          <View style={{ gap: spacing.sm }}>
            <Segmented value={kind} onChange={setKind} options={[{ value: 'waiting_on', label: 'Waiting on' }, { value: 'blocking', label: 'Blocking' }, { value: 'related', label: 'Related' }]} />
            <SearchBar value={text} onChange={setText} placeholder="Find a task by title or number" />
            {found.data ? found.data.length ? found.data.slice(0, 8).map((o) => (
              <Pressable key={o.id} disabled={run.isPending} onPress={() => run.mutate({ fn: () => taskToolsApi.addLink(t.id, kind, o.id), other: o.id })} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', opacity: run.isPending ? 0.5 : 1 }}>
                <T numberOfLines={2}>{o.title}</T><T kind="caption">{`${o.code} · ${o.statusLabel}`}</T>
              </Pressable>
            )) : <T kind="small">No tasks match.</T> : <T kind="small">{found.error ? errorMessage(found.error) : 'Looking…'}</T>}
            <Button label="Cancel" onPress={() => setAdding(false)} />
          </View>
        ) : <Button label="Link a task" icon="link-outline" onPress={() => { setError(''); setAdding(true); }} /> : null}
        {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      </Card>
    </View>
  );
}
