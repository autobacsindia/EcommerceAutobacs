/** After a task changed: the task itself, every task list, its parent, its job, and the numbers on Home. */
import { useQueryClient } from '@tanstack/react-query';
import type { Task } from '../api';
import { SUMMARY_KEY } from '../work/keys';
import { JOBS_KEY, REMINDER_KEY, SPACE_ROOT, subtasksKey, taskKey, TASKS_ROOT, jobKey } from './keys';

export function useRefreshTask() {
  const qc = useQueryClient();
  return async (next?: Task | null) => {
    if (next) qc.setQueryData(taskKey(next.id), next);
    const jobs = next?.project ? [qc.invalidateQueries({ queryKey: jobKey(next.project) }), qc.invalidateQueries({ queryKey: JOBS_KEY })] : [];
    const parent = next?.parent ? [qc.invalidateQueries({ queryKey: taskKey(next.parent.id), exact: true }), qc.invalidateQueries({ queryKey: subtasksKey(next.parent.id) })] : [];
    await Promise.all([
      qc.invalidateQueries({ queryKey: TASKS_ROOT }),
      qc.invalidateQueries({ queryKey: SUMMARY_KEY }),
      qc.invalidateQueries({ queryKey: SPACE_ROOT }),
      qc.invalidateQueries({ queryKey: REMINDER_KEY }),
      ...(next ? [qc.invalidateQueries({ queryKey: subtasksKey(next.id) })] : []),
      ...jobs, ...parent,
    ]);
  };
}
