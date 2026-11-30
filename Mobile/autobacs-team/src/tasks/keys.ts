/** React Query keys for tasks and jobs, shared by the tab and the detail screens. */
export const MY_TASKS_KEY = ['tasks', 'mine'] as const;
export const JOBS_KEY = ['jobs'] as const;
export const taskKey = (id: string) => ['task', id] as const;
export const commentsKey = (id: string) => ['task', id, 'comments'] as const;
export const jobKey = (id: string) => ['job', id] as const;
export const jobTasksKey = (id: string) => ['job', id, 'tasks'] as const;
export const jobUpdatesKey = (id: string) => ['job', id, 'updates'] as const;
