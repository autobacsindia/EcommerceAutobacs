/** React Query keys for tasks and jobs, shared by the tab and the detail screens. */
/** Every task list sits under this, so one invalidate refreshes them all. */
export const TASKS_ROOT = ['tasks'] as const;
export const MY_TASKS_KEY = ['tasks', 'mine'] as const;
/** Today screen's lists (overdue / due today / done today). */
export const TODAY_KEY = ['tasks', 'today'] as const;
export const PEOPLE_KEY = ['people'] as const;
/** The due-date limits per priority (rarely change). */
export const TASK_RULES_KEY = ['tasks-rules'] as const;
export const subtasksKey = (id: string) => ['task', id, 'subtasks'] as const;
export const JOBS_KEY = ['jobs'] as const;
export const taskKey = (id: string) => ['task', id] as const;
export const commentsKey = (id: string) => ['task', id, 'comments'] as const;
export const jobKey = (id: string) => ['job', id] as const;
export const jobTasksKey = (id: string) => ['job', id, 'tasks'] as const;
export const jobUpdatesKey = (id: string) => ['job', id, 'updates'] as const;
