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
export const mentionableKey = (id: string) => ['task', id, 'mentionable'] as const;
export const ASSIGNED_COMMENTS_KEY = ['assigned-comments'] as const;
export const PROJECT_PICK_KEY = ['project-pick'] as const;
export const orderPickKey = (q: string) => ['order-pick', q] as const;
export const SPACE_ROOT = ['task-space'] as const;
export const spaceKey = (team: string) => ['task-space', team] as const;
export const linksKey = (id: string) => ['task', id, 'links'] as const;
export const timeKey = (id: string) => ['task', id, 'time'] as const;
export const linkedMoneyKey = (kind: 'task' | 'project', id: string) => [kind === 'task' ? 'task' : 'job', id, 'money'] as const;
export const TIMER_KEY = ['task-timer'] as const;
export const REMINDER_KEY = ['project-reminder'] as const;
export const FORM_TEMPLATES_KEY = ['project-forms'] as const;
export const JOB_TEMPLATES_KEY = ['job-templates'] as const;
export const updateAuthorsKey = (id: string) => ['job', id, 'update-authors'] as const;
