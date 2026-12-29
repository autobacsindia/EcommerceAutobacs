/**
 * The quick actions a task row offers (swipe, board, Today): mark done and
 * move the due date. Never optimistic — the row changes after the server
 * answers; then a toast says what happened (with Undo for a date move) and
 * every task list re-reads. A 409 (someone changed it first) re-reads too.
 */
import { Alert } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, tasksApi, type TaskRow } from '../api';
import { addDays, formatDay, istDate } from '../lib/dates';
import { openSubtasksQuestion } from '../lib/taskDetails';
import { SUMMARY_KEY } from '../work/keys';
import { showToast } from '../ui/toast';
import { TASKS_ROOT, taskKey } from './keys';

export function useTaskActions() {
  const qc = useQueryClient();
  const refresh = (id: string) => Promise.all([
    qc.invalidateQueries({ queryKey: TASKS_ROOT }),
    qc.invalidateQueries({ queryKey: SUMMARY_KEY }),
    qc.invalidateQueries({ queryKey: taskKey(id) }),
  ]);
  const fail = (t: Pick<TaskRow, 'id'>, e: unknown) => {
    showToast({ text: errorMessage(e), tone: 'bad' });
    if (e instanceof ApiError && e.status === 409) void refresh(t.id);
  };

  const complete = useMutation({
    mutationFn: (t: TaskRow) => tasksApi.setStatus(t, 'done'),
    meta: { haptic: true },
    onSuccess: (next, t) => {
      showToast({ text: `Done · ${t.code}`, icon: 'checkmark-done-circle' });
      qc.setQueryData(taskKey(t.id), next);
      // A beat for the tick animation before the row leaves its list.
      setTimeout(() => void refresh(t.id), 450);
    },
    onError: (e, t) => fail(t, e),
  });

  const reschedule = useMutation({
    mutationFn: ({ t, dueOn }: { t: Pick<TaskRow, 'id' | 'rev' | 'dueOn' | 'dueTime' | 'code'>; dueOn: string | null; undo?: boolean }) =>
      tasksApi.update(t, { dueOn }),
    meta: { haptic: true },
    onSuccess: (next, { t, undo }) => {
      qc.setQueryData(taskKey(t.id), next);
      void refresh(t.id);
      if (undo) return showToast({ text: `${t.code} is back to its old date`, icon: 'arrow-undo' });
      const before = t.dueOn;
      showToast({
        text: next.dueOn ? `${t.code} moved to ${formatDay(next.dueOn)}` : `${t.code} has no date now`,
        icon: 'calendar',
        action: { label: 'Undo', run: () => reschedule.mutate({ t: next, dueOn: before, undo: true }) },
      });
    },
    onError: (e, { t }) => fail(t, e),
  });

  return {
    complete,
    /** Done from a card: asks first when sub-tasks are still open (as RV web does). */
    finish: (t: TaskRow) => {
      const ask = openSubtasksQuestion(t);
      if (!ask) return complete.mutate(t);
      Alert.alert(ask, undefined, [{ text: 'Not yet', style: 'cancel' }, { text: 'Yes, complete it', onPress: () => complete.mutate(t) }]);
    },
    reschedule,
    /** Tomorrow — or, on a Saturday, Monday (the office is closed Sunday). */
    snooze: (t: TaskRow) => {
      const today = istDate();
      const isSat = new Date(`${today}T00:00:00Z`).getUTCDay() === 6;
      reschedule.mutate({ t, dueOn: addDays(today, isSat ? 2 : 1) });
    },
  };
}
