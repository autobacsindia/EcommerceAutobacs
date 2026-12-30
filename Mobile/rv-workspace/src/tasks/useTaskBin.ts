/** Move a task to Trash (with Undo), bring it back, and make a copy: RV web's task menu. Each waits for the server. */
import { useRef } from 'react';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, tasksApi, type Task, type TaskRow } from '../api';
import { newClientId } from '../lib/device';
import { copyOf } from '../lib/taskDetails';
import { showToast } from '../ui/toast';
import { taskKey } from './keys';
import { useRefreshTask } from './useRefreshTask';

type Ref = Pick<TaskRow, 'id' | 'rev' | 'code'>;

export function useTaskBin() {
  const qc = useQueryClient();
  const refresh = useRefreshTask();
  const copyIds = useRef(new Map<string, string>());
  const fail = (t: Ref, e: unknown) => {
    showToast({ text: errorMessage(e), tone: 'bad' });
    if (e instanceof ApiError && e.status === 409) { void qc.invalidateQueries({ queryKey: taskKey(t.id) }); void refresh(); }
  };
  const restore = useMutation({
    mutationFn: (t: Ref) => tasksApi.update(t, { archived: false }),
    meta: { haptic: true },
    onSuccess: async (next) => { showToast({ text: `${next.code} restored`, icon: 'arrow-undo' }); await refresh(next); },
    onError: (e, t) => fail(t, e),
  });
  const trash = useMutation({
    mutationFn: (t: Ref) => tasksApi.update(t, { archived: true }),
    meta: { haptic: true },
    onSuccess: async (next) => {
      showToast({ text: `${next.code} moved to Trash`, icon: 'trash-outline', action: { label: 'Undo', run: () => restore.mutate(next) } });
      await refresh(next);
    },
    onError: (e, t) => fail(t, e),
  });
  const duplicate = useMutation({
    mutationFn: async (t: Ref) => {
      // One id per copy asked for, kept until it worked: a retry is the same copy.
      const id = copyIds.current.get(t.id) ?? newClientId();
      copyIds.current.set(t.id, id);
      return tasksApi.create(copyOf(await tasksApi.task(t.id), id));
    },
    meta: { haptic: true },
    onSuccess: async (made: Task, t) => {
      copyIds.current.delete(t.id);
      showToast({ text: `Copy made: ${made.code}`, action: { label: 'Open', run: () => router.push({ pathname: '/tasks/[id]', params: { id: made.id } }) } });
      await refresh(made);
    },
    onError: (e, t) => fail(t, e),
  });
  return { trash, restore, duplicate };
}
