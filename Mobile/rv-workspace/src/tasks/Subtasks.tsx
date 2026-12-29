/** A task's sub-tasks: add one, change its status here, or open it. The server says which you may open. */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, tasksApi, type Task } from '../api';
import { PICKABLE_STATUSES, type SubtaskRow } from '../api/tasks';
import { newClientId } from '../lib/device';
import { loaded } from '../lib/queryState';
import { SUBTASKS_MAX } from '../lib/taskDetails';
import { colors, font, spacing } from '../theme';
import { Button, Card, Segmented, T } from '../ui';
import { SectionTitle } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { subtasksKey, taskKey } from './keys';
import { useRefreshTask } from './useRefreshTask';

export function Subtasks({ t }: { t: Task }) {
  const qc = useQueryClient();
  const refresh = useRefreshTask();
  const q = useQuery({ queryKey: subtasksKey(t.id), queryFn: () => tasksApi.subtasks(t.id), retry: 0 });
  const [title, setTitle] = useState('');
  const [changing, setChanging] = useState<string | null>(null);
  const [error, setError] = useState('');
  const clientId = useRef(newClientId());
  const after = async () => {
    setError('');
    await Promise.all([qc.invalidateQueries({ queryKey: subtasksKey(t.id) }), qc.invalidateQueries({ queryKey: taskKey(t.id), exact: true }), refresh()]);
  };
  const add = useMutation({
    mutationFn: () => tasksApi.create({ title: title.trim(), parentId: t.id, clientId: clientId.current, shared: true }),
    meta: { haptic: true },
    onSuccess: async () => { setTitle(''); clientId.current = newClientId(); await after(); },
    onError: (e) => setError(errorMessage(e)),
  });
  const move = useMutation({
    mutationFn: ({ s, to }: { s: SubtaskRow; to: 'todo' | 'in_progress' | 'done' }) => tasksApi.setStatus(s, to),
    meta: { haptic: true },
    onSuccess: async (next) => { setChanging(null); qc.setQueryData(taskKey(next.id), next); await after(); },
    onError: (e) => {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) void q.refetch();
    },
  });
  const v = loaded(q);
  const list = v.kind === 'ready' ? v.data : null;
  const canAdd = !!t.can.subtask && (list?.total ?? 0) < SUBTASKS_MAX;
  if (!canAdd && !list?.subtasks.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Sub-tasks" count={list?.total || undefined} right={list?.total ? <T kind="caption">{`${list.done} done`}</T> : undefined} />
      <Card style={{ gap: 2, paddingVertical: 6 }}>
        {v.kind === 'failed' ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(v.error)}</T> : null}
        {list?.subtasks.map((s) => {
          const can = s.canOpen && s.can.status && s.bucket !== 'archived';
          return (
            <View key={s.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Pressable disabled={!can || move.isPending} onPress={() => setChanging(changing === s.id ? null : s.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${s.title}: ${s.statusLabel}${can ? '. Tap to change' : ''}`} style={{ paddingVertical: 10 }}>
                  <Ionicons name={s.status === 'done' ? 'checkmark-circle' : s.status === 'in_progress' ? 'play-circle' : 'ellipse-outline'} size={22} color={s.status === 'done' ? colors.green : s.status === 'in_progress' ? colors.info : colors.muted} />
                </Pressable>
                <Pressable disabled={!s.canOpen} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: s.id } })} accessibilityRole={s.canOpen ? 'button' : undefined}
                  style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
                  <View style={{ flex: 1 }}>
                    <T style={s.status === 'done' ? { textDecorationLine: 'line-through', color: colors.muted } : undefined} numberOfLines={2}>{s.title}</T>
                    <T kind="caption">{`${s.code} · ${s.statusLabel}${s.assignees.length ? ` · ${s.assignees.map((a) => a.name).join(', ')}` : ''}${s.canOpen ? '' : ' · not yours to open'}`}</T>
                  </View>
                  {s.canOpen ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
                </Pressable>
              </View>
              {changing === s.id && can ? (
                <Segmented value={s.status === 'waiting' ? null : s.status} onChange={(to) => { if (to !== s.status) move.mutate({ s, to }); }} options={PICKABLE_STATUSES.map((o) => ({ ...o, disabled: move.isPending }))} />
              ) : null}
            </View>
          );
        })}
        {canAdd ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <TextInput value={title} onChangeText={setTitle} placeholder="Add a sub-task" placeholderTextColor={colors.muted} maxLength={200} editable={!add.isPending} accessibilityLabel="Add a sub-task" returnKeyType="done"
              onSubmitEditing={() => { if (title.trim().length >= 2 && !add.isPending) add.mutate(); }}
              style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 8 }} />
            {title.trim().length >= 2 ? <Button label="Add" loading={add.isPending} onPress={() => add.mutate()} /> : null}
          </View>
        ) : null}
        {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      </Card>
    </View>
  );
}
