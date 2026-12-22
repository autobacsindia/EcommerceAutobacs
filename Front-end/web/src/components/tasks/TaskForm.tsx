'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CalendarDays, CalendarRange, Eye, Flag, FolderKanban, ListChecks, ListTree, Loader2, Lock, Repeat, Tag, Timer, UserPlus, Users, X } from 'lucide-react';
import TagInput from './TagInput';
import AssigneePicker from './AssigneePicker';
import { AvatarStack, DueTimeSelect } from './ui';
import { ListPicker } from './spaces';
import { ProjectPicker } from './ProjectPicker';
import { RepeatPicker } from './RepeatPicker';
import { DueRuleHint, dueCheck, managesDue, useTaskRules, DEFAULT_TASK_RULES } from './dueRules';
import apiClient from '@/lib/api-client';
import RichTextBox from '@/components/ui/RichTextBox';
import { taskKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { FOLLOWERS_MAX, LONG_TEXT_MAX, MAX_ASSIGNEES, TASK_PRIORITIES, estimateProblem, isPastDue, newClientId, parseDuration, type Assignee, type RepeatInput, type Task, type TaskPriority } from './types';
import { DateField } from '@/components/ui/DateField';

import { PastDueWarning } from './dueRules';

export { PastDueWarning };

type PickedOrder = { id: string; code: string };
type OrderOption = { id: string; code: string; customer: string };

/** Pick a recent paid order by number or customer name (the same picker team chat uses). */
/** `quiet`: plain text until hovered or typed in, with a short prompt — for the task window. */
export function OrderPicker({ value, onChange, quiet = false }: { value: PickedOrder | null; onChange: (o: PickedOrder | null) => void; quiet?: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const term = q.trim();
  const orders = useQuery({
    queryKey: ['chat', 'orders', 'recent', term.toLowerCase()],
    queryFn: () => apiClient.get<{ orders: OrderOption[] }>(`/chat/orders/recent?q=${encodeURIComponent(term)}`),
    enabled: open,
    staleTime: 30_000,
  });

  if (value) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-sm text-blue-800">
        Order {value.code}
        <button type="button" onClick={() => onChange(null)} aria-label="Remove order" className="rounded-full p-0.5 hover:bg-blue-100">
          <X className="h-3.5 w-3.5" />
        </button>
      </span>
    );
  }
  return (
    <div className="relative">
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        // Enter here picks the first match; it never submits the task form underneath.
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const first = open ? orders.data?.orders?.[0] : undefined;
          if (first) { onChange({ id: first.id, code: first.code }); setQ(''); setOpen(false); }
        }}
        placeholder={quiet ? 'Empty' : "Link an order — type its number or the customer's name (optional)"}
        aria-label="Link an order"
        className={quiet
          ? 'w-full rounded-md border border-transparent! bg-transparent! px-1.5 py-1 text-sm placeholder:text-gray-400 hover:border-gray-200! hover:bg-gray-50! focus:border-blue-500! focus:bg-white!'
          : 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm'}
      />
      {open && (orders.data?.orders?.length ?? 0) > 0 && (
        <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg">
          {orders.data!.orders.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange({ id: o.id, code: o.code }); setQ(''); setOpen(false); }}
                className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-gray-50"
              >
                <span className="font-medium">{o.code}</span>
                <span className="truncate text-gray-500">{o.customer}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The people the signed-in person may give a task to (the API decides). */
export function useAssignees() {
  return useQuery({
    queryKey: taskKeys.assignees(),
    queryFn: () => apiClient.get<{ people: Assignee[] }>('/staff/tasks/assignees'),
    staleTime: 5 * 60_000,
  });
}

/**
 * Who does it: the people picker behind a button, and — once several are picked —
 * one shared task (the default: one status, one conversation) or a copy each.
 */
export function PeopleField({ people, selected, onChange, copies, onCopies }: {
  people: Assignee[]; selected: string[]; onChange: (ids: string[]) => void; copies: boolean; onCopies: (copies: boolean) => void;
}) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const chosen = selected.map((id) => byId.get(id)).filter((p): p is Assignee => !!p);
  const n = selected.length;
  const choice = (value: boolean, title: string, hint: string) => (
    <label className={`flex flex-1 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${copies === value ? 'border-blue-500 bg-blue-50' : 'border-gray-200'}`}>
      <input type="radio" name="task-copies" checked={copies === value} onChange={() => onCopies(value)} className="mt-0.5 h-4 w-4" />
      <span>
        <span className="block text-sm font-medium text-gray-900">{title}</span>
        <span className="block text-xs font-normal text-gray-500">{hint}</span>
      </span>
    </label>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-xs font-medium text-gray-500"><Users aria-hidden className="h-3.5 w-3.5" /> Assignees</span>
        <AssigneePicker
          people={people}
          selected={selected}
          onChange={onChange}
          max={MAX_ASSIGNEES}
          label="Assignees"
          triggerLabel="Who does it"
          trigger={n ? (
            <span className="inline-flex items-center gap-2 rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-800 hover:border-gray-300">
              <AvatarStack people={chosen} max={4} size="sm" />
              <span className="max-w-[14rem] truncate">{chosen.map((p) => (p.me ? 'Me' : p.name.split(' ')[0])).join(', ')}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-gray-300 px-2 py-1 text-sm text-gray-500 hover:border-gray-400">
              <UserPlus aria-hidden className="h-4 w-4" /> Add assignee
            </span>
          )}
        />
      </div>
      {n === 0 && <p className="text-xs text-red-600">Pick at least one person.</p>}
      <p className="text-xs font-normal text-gray-500">Only the people doing the work. To keep someone informed, add them as a follower.</p>
      {n > 1 && (
        <fieldset className="flex flex-col gap-2 sm:flex-row">
          <legend className="sr-only">One task or a copy each</legend>
          {choice(false, 'One shared task', 'One status and one conversation for everyone.')}
          {choice(true, 'Own copy each', `${n} tasks — each person marks their own done.`)}
        </fieldset>
      )}
    </div>
  );
}

/**
 * Who follows it: they see it and hear about it, but do not do it — so a late
 * task never counts against them. The same picker and rules as the task page's
 * Followers field: anyone you may give a task to, never someone doing it.
 */
export function FollowersPicker({ people, assigned, selected, onChange }: {
  people: Assignee[]; assigned: string[]; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const chosen = selected.map((id) => byId.get(id)).filter((p): p is Assignee => !!p);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-1 text-xs font-medium text-gray-500"><Eye aria-hidden className="h-3.5 w-3.5" /> Followers</span>
      <AssigneePicker
        people={people.filter((p) => !assigned.includes(p.id))}
        selected={selected}
        onChange={onChange}
        max={FOLLOWERS_MAX}
        label="Followers"
        triggerLabel="Choose followers"
        trigger={chosen.length ? (
          <span className="inline-flex items-center gap-2 rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-800 hover:border-gray-300">
            <AvatarStack people={chosen} max={4} size="sm" />
            <span className="max-w-[14rem] truncate">{chosen.map((p) => (p.me ? 'Me' : p.name.split(' ')[0])).join(', ')}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-gray-300 px-2 py-1 text-sm text-gray-500 hover:border-gray-400">
            <UserPlus aria-hidden className="h-4 w-4" /> Add follower
          </span>
        )}
      />
    </div>
  );
}

/** New task, for anyone in the panel (yourself included). */
/**
 * `listTeam` is the space whose lists the form offers (the team being shown, or
 * the person's own); `defaultListId` starts it in the list on screen.
 */
export default function TaskForm({ onDone, onCancel, listTeam, defaultListId, defaultProjectId, defaultProjectListId, personal = false }: {
  onDone: (task: Task) => void; onCancel: () => void; listTeam?: string | null; defaultListId?: string;
  /** Made inside a project: starts in it. */
  defaultProjectId?: string;
  /** Made inside one list of that project: starts in it too (while the project stays the same). */
  defaultProjectListId?: string;
  /** Made in the Personal list: private, so there is nobody to give it to and no team list. */
  personal?: boolean;
}) {
  const queryClient = useQueryClient();
  const people = useAssignees();
  const choices = people.data?.people ?? [];
  const me = choices.find((p) => p.me);
  // One id for this form: pressing Create twice (or a retried request) makes one task.
  const clientId = useRef(newClientId());
  const [form, setForm] = useState({ title: '', description: '', steps: '', priority: 'normal' as TaskPriority, dueOn: '', dueTime: null as string | null, startOn: '', tags: [] as string[] });
  // null until the person touches the list: it then starts with just "me" ticked.
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = picked ?? (me ? [me.id] : []);
  // Several people share one task unless the giver asks for a copy each.
  const [copies, setCopies] = useState(false);
  const many = copies && chosen.length > 1;
  // Followers only watch. Someone also picked to do it only does it (the server drops them too).
  const [followerPick, setFollowerPick] = useState<string[]>([]);
  const followers = followerPick.filter((id) => !chosen.includes(id));
  const pickPeople = (ids: string[]) => { setPicked(ids); setFollowerPick((f) => f.filter((id) => !ids.includes(id))); };
  const [order, setOrder] = useState<PickedOrder | null>(null);
  const [listId, setListId] = useState<string | null>(defaultListId ?? null);
  const [projectId, setProjectId] = useState<string | null>(defaultProjectId ?? null);
  const [error, setError] = useState('');
  const [estimate, setEstimate] = useState('');
  const [repeat, setRepeat] = useState<RepeatInput | null>(null);
  const estimateMinutes = estimate.trim() ? parseDuration(estimate) : undefined;
  const estimateError = estimateMinutes === undefined ? '' : estimateProblem(estimateMinutes);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const datesBackwards = !!form.startOn && !!form.dueOn && form.startOn > form.dueOn;
  // A new task starts in To Do, so the date is optional (DuePrompt.tsx asks for one when it moves on);
  // a repeating task needs one. A date picked must be within its priority's limit (the server checks again).
  const rules = useTaskRules().data ?? DEFAULT_TASK_RULES;
  const manager = managesDue(me, chosen.map((id) => choices.find((p) => p.id === id)));
  // The form scrolls and the buttons do not, so the field at fault may be out of sight:
  // the one thing still missing is always said beside Create, never left to be guessed.
  const peopleProblem = personal ? ''
    : people.isPending ? 'Loading the list of people…'
      : people.isError ? 'Could not load the list of people.'
        : !choices.length ? 'There is nobody you can give a task to. Ask the admin to check your staff access.'
          : !chosen.length ? 'Pick who does it (Assignees) to continue.' : '';
  const blockedBecause = !form.title.trim() ? 'Add a title to continue.'
    : peopleProblem ? peopleProblem
      : datesBackwards ? 'The start date is after the due date.'
        : !form.dueOn && repeat ? 'A repeating task needs a due date.'
          : dueCheck(form.dueOn, form.priority, rules).tooLate || (estimateError ? `Time estimate: ${estimateError}` : '');

  const create = useMutation({
    mutationFn: () => apiClient.post<{ task: Task; tasks: Task[] }>('/staff/tasks', {
      title: form.title.trim(),
      description: form.description.trim(),
      ...(personal ? { personal: true } : { assigneeIds: chosen, shared: !copies, ...(followers.length ? { followerIds: followers } : {}) }),
      ...(estimateMinutes ? { estimateMinutes } : {}),
      ...(repeat ? { repeat } : {}),
      checklist: form.steps.split('\n').map((l) => l.trim()).filter(Boolean),
      priority: form.priority,
      dueOn: form.dueOn || null,
      ...(form.dueOn && form.dueTime ? { dueTime: form.dueTime } : {}),
      startOn: form.startOn || null,
      tags: form.tags,
      orderId: order?.id || null,
      ...(listId && !personal ? { listId } : {}),
      ...(projectId && !personal ? { projectId } : {}),
      ...(projectId && !personal && defaultProjectListId && projectId === defaultProjectId ? { projectListId: defaultProjectListId } : {}),
      clientId: clientId.current,
    }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: taskKeys.all });
      const n = res.tasks?.length ?? 1;
      toast.success(n > 1 ? `${n} tasks created` : 'Task created');
      onDone(res.task);
    },
    onError: (e) => setError(errorMessage(e, 'Could not create the task.')),
  });

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); setError(''); if (!blockedBecause) create.mutate(); }}
      className="flex max-h-[85vh] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
        <h2 className="text-sm font-semibold text-gray-900">New task</h2>
        <button type="button" onClick={onCancel} aria-label="Close" className="rounded-md p-1 text-gray-500 hover:bg-gray-100"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <input
          value={form.title}
          onChange={(e) => set({ title: e.target.value })}
          maxLength={200}
          required
          autoFocus
          placeholder="What needs doing? e.g. Call Bosch about order #51234"
          aria-label="Title"
          className="w-full border-0 bg-transparent p-0 text-lg font-semibold text-gray-900 outline-none placeholder:font-normal placeholder:text-gray-400"
        />
        <RichTextBox
          value={form.description}
          onChange={(description) => set({ description })}
          maxLength={LONG_TEXT_MAX}
          minHeightClass="min-h-[4.5rem]"
          placeholder="Add a description (optional)"
          ariaLabel="Notes"
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium text-gray-500">
            <span className="mb-1 flex items-center gap-1"><Flag aria-hidden className="h-3.5 w-3.5" /> Priority</span>
            <select value={form.priority} onChange={(e) => set({ priority: e.target.value as TaskPriority })} className="w-full rounded-lg border border-gray-200 px-2 py-2 text-sm">
              {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-gray-500">
            <span className="mb-1 flex items-center gap-1"><CalendarDays aria-hidden className="h-3.5 w-3.5" /> Due date {repeat ? <span className="text-red-600" aria-hidden>*</span> : <span className="font-normal text-gray-400">(optional)</span>}</span>
            <DateField aria-label="Due date" required={!!repeat} value={form.dueOn} min={form.startOn || undefined} onChange={(v) => set({ dueOn: v, ...(v ? {} : { dueTime: null }) })} className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
            {form.dueOn && (
              <DueTimeSelect value={form.dueTime} onChange={(dueTime) => set({ dueTime })} className="mt-1.5 w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
            )}
          </label>
          <label className="text-xs font-medium text-gray-500">
            <span className="mb-1 flex items-center gap-1"><CalendarRange aria-hidden className="h-3.5 w-3.5" /> Start date</span>
            <DateField aria-label="Start date" value={form.startOn} max={form.dueOn || undefined} onChange={(v) => set({ startOn: v })} className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
          </label>
        </div>
        <PastDueWarning dueOn={form.dueOn} dueTime={form.dueTime} />
        <DueRuleHint dueOn={form.dueOn} priority={form.priority} manager={manager} personal={personal} />
        {datesBackwards && <p role="alert" className="text-xs font-medium text-red-700">The start date is after the due date.</p>}
        {/* A <div>, not a <label>: a label sends clicks on its text to its first control,
            which is the first tag's "Remove" button — clicking the caption deleted a tag. */}
        <div className="block text-xs font-medium text-gray-500">
          <span className="mb-1 flex items-center gap-1"><Tag aria-hidden className="h-3.5 w-3.5" /> Tags (optional)</span>
          <TagInput value={form.tags} onChange={(tags) => set({ tags })} />
        </div>
        <label className="block text-xs font-medium text-gray-500">
          <span className="mb-1 flex items-center gap-1"><Timer aria-hidden className="h-3.5 w-3.5" /> Time estimate (optional)</span>
          <input value={estimate} onChange={(e) => setEstimate(e.target.value)} maxLength={12} placeholder="e.g. 45, 2h or 1h 30m" className="w-40 rounded-lg border border-gray-200 px-2 py-1 text-sm text-gray-900" />
          {estimateError && <span role="alert" className="mt-1 block text-red-700">{estimateError}</span>}
        </label>
        <div className="text-xs font-medium text-gray-500">
          <span className="mb-1 flex items-center gap-1"><Repeat aria-hidden className="h-3.5 w-3.5" /> Repeats</span>
          <RepeatPicker value={repeat} onChange={setRepeat} dueOn={form.dueOn} idPrefix="new-task-repeat" />
          {repeat && <span className="mt-1 block font-normal text-gray-500">When it is marked done, the next one is made by itself.</span>}
        </div>
        {personal && (
          <p className="flex items-center gap-1.5 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600"><Lock aria-hidden className="h-3.5 w-3.5" /> Only you will see this task.</p>
        )}
        {!personal && (choices.length > 1 || (choices.length === 1 && !me)) && <PeopleField people={choices} selected={chosen} onChange={pickPeople} copies={copies} onCopies={setCopies} />}
        {!personal && choices.length > 1 && <FollowersPicker people={choices} assigned={chosen} selected={followers} onChange={setFollowerPick} />}
        {!personal && choices.length === 1 && !!me && (
          <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">This task is for you.</p>
        )}
        <label className="block text-xs font-medium text-gray-500">
          <span className="mb-1 flex items-center gap-1"><ListChecks aria-hidden className="h-3.5 w-3.5" /> Checklist (optional) — one step per line</span>
          <textarea
            value={form.steps}
            onChange={(e) => set({ steps: e.target.value })}
            rows={2}
            placeholder={'Pack the parcel\nBook the courier'}
            aria-label="Checklist steps"
            className="w-full resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm font-normal"
          />
        </label>
        <OrderPicker value={order} onChange={setOrder} />
        {listTeam && !personal && (
          <div className="flex items-center gap-2 text-xs font-medium text-gray-500">
            <span className="flex shrink-0 items-center gap-1"><ListTree aria-hidden className="h-3.5 w-3.5" /> List</span>
            <ListPicker team={listTeam} value={listId} onChange={setListId} className="rounded-lg border border-gray-200 px-2 py-1" />
          </div>
        )}
        {!personal && (
          <div className="flex items-center gap-2 text-xs font-medium text-gray-500">
            <span className="flex shrink-0 items-center gap-1"><FolderKanban aria-hidden className="h-3.5 w-3.5" /> Project</span>
            <ProjectPicker value={projectId} onChange={setProjectId} className="rounded-lg border border-gray-200 px-2 py-1" />
          </div>
        )}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 bg-gray-50 px-5 py-3">
        {blockedBecause && !create.isPending && (
          <p role="status" className="mr-auto text-xs text-gray-500">
            {blockedBecause}
            {people.isError && blockedBecause === peopleProblem && (
              <button type="button" onClick={() => people.refetch()} className="ml-1 font-semibold text-blue-700 underline">Try again</button>
            )}
          </p>
        )}
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100">Cancel</button>
        <button
          type="submit"
          disabled={create.isPending || !!blockedBecause}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
        >
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {many ? `Create ${chosen.length} tasks` : 'Create task'}
        </button>
      </div>
    </form>
  );
}
