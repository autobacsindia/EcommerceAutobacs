/**
 * One task: title and facts, accept, status, dates, people, notes and details,
 * steps, sub-tasks, linked tasks, time, files, updates and the full activity.
 * The parts live in src/tasks; what each person may do is the server's `can`.
 *
 * Every change goes to the server first and the screen shows the server's
 * answer. A change someone else made first comes back 409; the screen reloads
 * and says so. `?edit=people` (from a swipe's Reassign) opens the people editor.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { ApiError, errorMessage, tasksApi, type Assignee, type Frame, type Task, type TaskFile } from '../../src/api';
import { PICKABLE_STATUSES } from '../../src/api/tasks';
import { addDays, formatDay, formatWhen, istDate } from '../../src/lib/dates';
import { historyIcon, historyText } from '../../src/lib/history';
import { richTextToPlain } from '../../src/lib/richText';
import { minutesText, openSubtasksQuestion, repeatText, stageOf } from '../../src/lib/taskDetails';
import { TASK_FILES_MAX } from '../../src/lib/taskFiles';
import { followerCandidates, followerChange, followersLine } from '../../src/lib/tasks';
import { leaverNote, mayReassign } from '../../src/lib/leaverTask';
import { DEFAULT_TASK_RULES, dueCheck, dueRequired } from '../../src/lib/taskDueRules';
import { useMe } from '../../src/auth/session';
import { DatePanel } from '../../src/tasks/DatePanel';
import { DetailsEditor } from '../../src/tasks/DetailsEditor';
import { Links, useLinks, waitingCount } from '../../src/tasks/Links';
import { Steps } from '../../src/tasks/Steps';
import { Subtasks } from '../../src/tasks/Subtasks';
import { dueWords } from '../../src/tasks/TaskCard';
import { FileList, PickTaskFiles, PickedList } from '../../src/tasks/TaskFiles';
import { TaskMenu } from '../../src/tasks/TaskMenu';
import { LinkedMoney } from '../../src/tasks/LinkedMoney';
import { TimeCard } from '../../src/tasks/TimeCard';
import { Updates } from '../../src/tasks/Updates';
import { useRefreshTask } from '../../src/tasks/useRefreshTask';
import { jobKey, PEOPLE_KEY, TASK_RULES_KEY, TASKS_ROOT, taskKey } from '../../src/tasks/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, Segmented, T, type Tone } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton } from '../../src/ui/kit';
import { Avatar, AvatarStack, FilterChip, ProgressBar, SearchBar, SectionTitle } from '../../src/ui/premium';
import { showToast } from '../../src/ui/toast';
import { loaded } from '../../src/lib/queryState';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable } from '../../src/ui/selectable';

const STATUS_TONE: Record<Task['status'], Tone> = { todo: 'grey', in_progress: 'info', waiting: 'warn', done: 'ok' };
const PRIORITIES: { value: Task['priority']; label: string }[] = [
  { value: 'urgent', label: 'Urgent' }, { value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' },
];

function usePeople(enabled: boolean) {
  return useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), enabled, staleTime: 10 * 60_000 });
}

// ── files on the task ────────────────────────────────────────────────────────

function Files({ t, onSaved, onFail }: { t: Task; onSaved: (n: Task) => Promise<void>; onFail: (e: unknown) => void }) {
  const [picked, setPicked] = useState<Frame[]>([]);
  const add = useMutation({
    mutationFn: () => tasksApi.addFiles(t.id, picked),
    meta: { haptic: true },
    onSuccess: async (n) => { setPicked([]); await onSaved(n); },
    onError: onFail,
  });
  const remove = useMutation({ mutationFn: (f: TaskFile) => tasksApi.removeFile(t.id, f.url), meta: { haptic: true }, onSuccess: onSaved, onError: onFail });
  const can = !!t.can.files;
  if (!t.files.length && !can) return null;
  const busy = add.isPending || remove.isPending;
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Files" count={t.files.length || undefined} />
      <FileList files={t.files} busy={busy} onRemove={(f) => (f.canRemove ? () => remove.mutate(f as TaskFile) : undefined)} />
      {can ? (
        <Card style={{ gap: spacing.sm }}>
          <PickedList files={picked} onChange={setPicked} disabled={busy} />
          <PickTaskFiles files={picked} onChange={setPicked} max={Math.max(0, Math.min(10, TASK_FILES_MAX - t.files.length))} disabled={busy} />
          {picked.length ? <Button label={`Add ${picked.length === 1 ? 'this file' : `these ${picked.length} files`}`} icon="cloud-upload-outline" variant="primary" loading={add.isPending} disabled={busy} onPress={() => add.mutate()} /> : null}
        </Card>
      ) : null}
    </View>
  );
}

// ── edit panel (date / priority / people) ───────────────────────────────────

type EditTab = 'date' | 'priority' | 'people' | 'followers';

function EditPanel({ t, start, onSaved, onFail }: { t: Task; start: Exclude<EditTab, 'priority'>; onSaved: (n: Task | null) => void; onFail: (e: unknown) => void }) {
  const today = istDate();
  const [tab, setTab] = useState<EditTab>(start);
  const [day, setDay] = useState(t.dueOn ?? '');
  const [time, setTime] = useState(t.dueTime ?? '');
  // Offer only what the server accepts: "No date" where a date may come off, and a day within the priority's limit.
  const needsDate = dueRequired(t);
  const rules = useQuery({ queryKey: TASK_RULES_KEY, queryFn: () => tasksApi.rules(), staleTime: 10 * 60_000, enabled: tab === 'date' });
  const { tooLate, latest } = dueCheck(day || null, t.priority, today, rules.data ?? DEFAULT_TASK_RULES);
  const [find, setFind] = useState('');
  const [chosen, setChosen] = useState<Assignee[] | null>(null);
  const people = usePeople(tab === 'people' || tab === 'followers');
  const current = chosen ?? (people.data ?? []).filter((p) => t.assignees.some((a) => a.id === p.id));
  const save = useMutation({
    mutationFn: (changes: Parameters<typeof tasksApi.update>[1]) => tasksApi.update(t, changes),
    meta: { haptic: true },
    onSuccess: onSaved,
    onError: onFail,
  });
  const pool = tab === 'followers' ? followerCandidates(people.data ?? [], t.assignees) : (people.data ?? []);
  const list = pool.filter((p) => `${p.name} ${p.teamLabel}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 10);
  // Followers by id, so someone already following who is not in the pick list is never dropped by a save.
  const following = (t.followers ?? []).flatMap((f) => (f.id ? [f.id] : []));
  const [picked, setPicked] = useState<string[] | null>(null);
  const nowFollowing = picked ?? following;
  const nameOf = (id: string) => t.followers?.find((f) => f.id === id)?.name ?? people.data?.find((p) => p.id === id)?.name ?? '';
  const follow = useMutation({
    mutationFn: () => tasksApi.setFollowers(t.id, followerChange(following, nowFollowing)),
    meta: { haptic: true },
    onSuccess: onSaved,
    onError: onFail,
  });
  const tabs: { value: EditTab; label: string }[] = [
    ...(t.can.edit ? [{ value: 'date' as const, label: 'Due date' }, { value: 'priority' as const, label: 'Priority' }] : []),
    ...(!mayReassign(t) ? [] : [{ value: 'people' as const, label: 'People' }]),
    ...(t.can.followers ? [{ value: 'followers' as const, label: 'Followers' }] : []),
  ];

  return (
    <Animated.View entering={FadeInDown.duration(180)}>
      <Card style={{ gap: spacing.md, borderColor: colors.green }}>
        <Segmented value={tab} onChange={setTab} options={tabs} />
        {tab === 'date' ? (
          <View style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {[{ l: 'Today', v: today }, { l: 'Tomorrow', v: addDays(today, 1) }, { l: 'In 3 days', v: addDays(today, 3) }, { l: 'Next week', v: addDays(today, 7) }].map((o) => (
                <FilterChip key={o.l} label={o.l} on={day === o.v} onPress={() => setDay(o.v)} />
              ))}
              {needsDate ? null : <FilterChip label="No date" on={!day} onPress={() => setDay('')} />}
            </View>
            <DateField label="Or pick a day" value={day} onChange={setDay} min={today} max={latest} />
            {day ? <DateField label="Time (optional)" mode="time" value={time} onChange={setTime} /> : null}
            {day && time ? <FilterChip label="No time" on={false} onPress={() => setTime('')} /> : null}
            {tooLate ? <T kind="small" style={{ color: colors.bad }}>{tooLate}</T> : null}
            {needsDate ? <T kind="caption">{t.repeat ? 'A repeating task' : 'A task that has started'} must keep a due date, so it can be moved but not removed.</T> : null}
            <T kind="caption">A date far away may need your head’s OK — the server will say.</T>
            <Button label={day ? `Set due ${formatDay(day)}${time ? `, ${time}` : ''}` : 'Remove the due date'} variant="primary" loading={save.isPending} disabled={((day || null) === t.dueOn && (time || null) === (t.dueTime ?? null)) || !!tooLate || (needsDate && !day)} onPress={() => save.mutate({ dueOn: day || null, dueTime: day && time ? time : null })} />
          </View>
        ) : tab === 'priority' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {PRIORITIES.map((p) => (
              <FilterChip key={p.value} label={p.label} icon="flag-outline" on={t.priority === p.value} onPress={() => { if (p.value !== t.priority && !save.isPending) save.mutate({ priority: p.value }); }} />
            ))}
          </View>
        ) : tab === 'followers' ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="caption">Followers get this task’s updates and comments without doing it. Only the people here (and whoever does it or gave it) are told.</T>
            {nowFollowing.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {nowFollowing.map((id) => (
                  <Pressable key={id} onPress={() => setPicked(nowFollowing.filter((x) => x !== id))} accessibilityRole="button" accessibilityLabel={`${nameOf(id)}. Stop following`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bg, borderRadius: radius.pill, paddingRight: 10 }}>
                    <Avatar name={nameOf(id) || '?'} size={26} /><T kind="small">{nameOf(id) || 'Someone'}</T><Ionicons name="close" size={13} color={colors.muted} />
                  </Pressable>
                ))}
              </View>
            ) : <T kind="small">Nobody follows it yet.</T>}
            <SearchBar value={find} onChange={setFind} placeholder="Find a person or team" />
            {people.isPending ? <T kind="small">Loading people…</T> : people.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(people.error)}</T> : list.map((p) => {
              const on = nowFollowing.includes(p.id);
              return (
                <Pressable key={p.id} onPress={() => setPicked(on ? nowFollowing.filter((x) => x !== p.id) : [...nowFollowing, p.id])} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
                  <Avatar name={p.name} size={30} />
                  <View style={{ flex: 1 }}><T kind="bodyBold">{p.name}</T><T kind="caption">{p.teamLabel}</T></View>
                  <Ionicons name={on ? 'eye' : 'eye-outline'} size={22} color={on ? colors.green : colors.line} />
                </Pressable>
              );
            })}
            {(() => {
              const c = followerChange(following, nowFollowing);
              const n = c.add.length + c.remove.length;
              return <Button label={n ? `Save followers (${nowFollowing.length})` : 'No changes yet'} variant="primary" loading={follow.isPending} disabled={!n} onPress={() => follow.mutate()} />;
            })()}
          </View>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <SearchBar value={find} onChange={setFind} placeholder="Find a person or team" />
            {people.isPending ? <T kind="small">Loading people…</T> : people.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(people.error)}</T> : list.map((p) => {
              const on = current.some((x) => x.id === p.id);
              return (
                <Pressable key={p.id} onPress={() => setChosen(on ? current.filter((x) => x.id !== p.id) : [...current, p])} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
                  <Avatar name={p.name} size={30} />
                  <View style={{ flex: 1 }}><T kind="bodyBold">{p.name}</T><T kind="caption">{p.teamLabel}</T></View>
                  <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.line} />
                </Pressable>
              );
            })}
            <Button label={current.length ? `Save — ${current.length} ${current.length === 1 ? 'person' : 'people'}` : 'Pick at least one person'} variant="primary" loading={save.isPending}
              disabled={!chosen || !current.length} onPress={() => save.mutate({ assigneeIds: current.map((p) => p.id) })} />
          </View>
        )}
      </Card>
    </Animated.View>
  );
}

// ── screen ───────────────────────────────────────────────────────────────────

function TaskScreenContent() {
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: taskKey(id), queryFn: () => tasksApi.task(id), enabled: !!id });
  const refresh = useRefreshTask();
  const links = useLinks(id);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Exclude<EditTab, 'priority'> | null>(edit === 'people' ? 'people' : edit === 'followers' ? 'followers' : null);
  const me = useMe();
  const [panel, setPanel] = useState<'' | 'details' | 'menu'>('');
  const [asking, setAsking] = useState(false);
  const [more, setMore] = useState(20);
  const projectId = q.data?.project ?? null;
  const project = useQuery({ queryKey: jobKey(projectId ?? ''), queryFn: () => tasksApi.job(projectId!), enabled: !!projectId, retry: 0 });
  const [celebrate, setCelebrate] = useState(false);

  async function afterChange(next: Task) {
    setError(null);
    await refresh(next);
  }
  async function onFail(e: unknown) {
    setError(errorMessage(e));
    // The card above may be off screen when the change was made lower down.
    showToast({ text: errorMessage(e), tone: 'bad' });
    // Someone changed it first (409): show them what it is now.
    if (e instanceof ApiError && e.status === 409) await q.refetch();
  }
  const status = useMutation({
    mutationFn: (s: Task['status']) => tasksApi.setStatus(q.data!, s as never),
    meta: { haptic: true },
    onSuccess: async (next) => {
      if (next.status === 'done') { setCelebrate(true); setTimeout(() => setCelebrate(false), 2200); }
      await afterChange(next);
    },
    onError: onFail,
  });
  const stage = useMutation({ mutationFn: (stageId: string) => tasksApi.update(q.data!, { stageId }), meta: { haptic: true }, onSuccess: afterChange, onError: onFail });
  const accept = useMutation({ mutationFn: () => tasksApi.accept(q.data!), meta: { haptic: true }, onSuccess: afterChange, onError: onFail });
  const take = useMutation({ mutationFn: () => tasksApi.update(q.data!, { assigneeIds: [me.id] }), meta: { haptic: true }, onSuccess: afterChange, onError: onFail });
  const followMe = useMutation({
    mutationFn: (on: boolean) => tasksApi.setFollowers(id, on ? { add: [me.id] } : { remove: [me.id] }),
    meta: { haptic: true },
    onSuccess: async (next, on) => {
      showToast({ text: on ? 'You’re following this task' : 'You stopped following it' });
      if (!next) { await qc.invalidateQueries({ queryKey: TASKS_ROOT }); router.back(); return; }
      await afterChange(next);
    },
    onError: onFail,
  });
  // A failed refetch keeps the task and any comment being typed.
  const v = loaded(q);
  if (v.kind === 'loading') return <DetailSkeleton />;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const t = v.data;
  const notes = richTextToPlain(t.description);
  const busy = status.isPending || stage.isPending || accept.isPending || take.isPending;
  const left = leaverNote(t);
  const due = dueWords(t);
  const history = t.history ?? [];
  const live = t.bucket !== 'archived';
  const stages = project.data?.statuses ?? [];
  const shownStage = stageOf(stages, t);
  const openSubs = openSubtasksQuestion(t);
  const waiting = links.data && t.bucket === 'open' ? waitingCount(links.data) : 0;
  const finish = () => { setAsking(false); status.mutate('done'); };
  const facts: [string, string][] = ([
    ['Starts', t.startOn ? formatDay(t.startOn) : ''],
    ['Estimate', t.estimateMinutes ? minutesText(t.estimateMinutes) : ''],
    ['Repeats', t.repeat ? t.repeat.label ?? repeatText(t.repeat as never) : ''],
    ['Order', t.order?.code ?? ''],
    ['Tags', (t.tags ?? []).join(', ')],
    ['Project list', project.data?.lists?.find((l) => l.id === t.projectList)?.name ?? ''],
  ] as [string, string][]).filter(([, value]) => value);

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void qc.invalidateQueries({ queryKey: taskKey(id) })}>
      <Stack.Screen
        options={{
          title: t.code,
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: 18 }}>
              {t.can.edit ? (
                <Pressable onPress={() => { setEditing(null); setPanel(panel === 'details' ? '' : 'details'); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="Edit the title, notes and details">
                  <Ionicons name={panel === 'details' ? 'close' : 'create-outline'} size={22} color={colors.ink} />
                </Pressable>
              ) : null}
              <Pressable onPress={() => setPanel(panel === 'menu' ? '' : 'menu')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Share, copy or delete">
                <Ionicons name={panel === 'menu' ? 'close' : 'ellipsis-horizontal'} size={22} color={colors.ink} />
              </Pressable>
            </View>
          ),
        }}
      />

      {panel === 'menu' ? <TaskMenu t={t} onDone={() => setPanel('')} /> : null}
      {panel === 'details' ? <DetailsEditor t={t} onClose={() => setPanel('')} onSaved={async (n) => { setPanel(''); showToast({ text: 'Saved' }); await afterChange(n); }} reload={async () => (await q.refetch()).data} /> : null}

      <View style={{ gap: 8 }}>
        {t.parent ? (
          <Pressable onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: t.parent!.id } })} accessibilityRole="button">
            <T kind="caption">{`Sub-task of ${t.parent.code} ${t.parent.title}`}</T>
          </Pressable>
        ) : null}
        <T kind="h1" style={{ fontSize: 22, lineHeight: 28 }}>{t.title}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={t.statusLabel} tone={STATUS_TONE[t.status]} />
          {t.priority !== 'normal' ? <Chip label={t.priorityLabel} tone={t.priority === 'low' ? 'grey' : 'bad'} icon="flag" /> : null}
          {t.personal ? <Chip label="Personal" icon="lock-closed-outline" /> : null}
          {!live ? <Chip label="In Trash" tone="bad" icon="trash-outline" /> : null}
          {due ? <Chip label={due.text} tone={due.tone === 'bad' ? 'bad' : due.tone === 'warn' ? 'warn' : 'grey'} icon="calendar-outline" /> : null}
        </View>
      </View>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <T kind="caption" style={{ width: 64 }}>From</T>
          <Avatar name={t.createdBy.name || '?'} size={24} />
          <T kind="bodyBold">{t.createdBy.name || 'Your team'}</T>
        </View>
        <Pressable disabled={!mayReassign(t)} onPress={() => setEditing('people')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole={mayReassign(t) ? 'button' : undefined}>
          <T kind="caption" style={{ width: 64 }}>For</T>
          <AvatarStack names={t.assignees.map((a) => a.name)} max={4} size={24} />
          <T kind="small" style={{ flex: 1 }} numberOfLines={1}>{t.assignees.map((a) => (a.left ? `${a.name} (left)` : a.name)).join(', ')}</T>
          {mayReassign(t) ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
        </Pressable>
        <Pressable disabled={!t.can.edit} onPress={() => setEditing('date')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole={t.can.edit ? 'button' : undefined}>
          <T kind="caption" style={{ width: 64 }}>Due</T>
          <Ionicons name="calendar-outline" size={18} color={due?.tone === 'bad' ? colors.bad : colors.muted} />
          <T kind="small" style={{ flex: 1 }}>{t.dueOn ? `${formatDay(t.dueOn)}${t.dueTime ? `, ${t.dueTime}` : ''}` : 'No date'}</T>
          {t.can.edit ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
        </Pressable>
        {t.project ? (
          <Pressable disabled={!project.data} onPress={() => router.push({ pathname: '/jobs/[id]', params: { id: t.project! } })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole="button">
            <T kind="caption" style={{ width: 64 }}>Project</T>
            <T kind="small" style={{ flex: 1 }} numberOfLines={1}>{project.data?.name ?? 'In a project'}</T>
            {project.data ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
          </Pressable>
        ) : null}
        {facts.map(([label, value]) => (
          <View key={label} style={{ flexDirection: 'row', gap: 10 }}>
            <T kind="caption" style={{ width: 64 }}>{label}</T><T kind="small" style={{ flex: 1 }}>{value}</T>
          </View>
        ))}
        {t.followers !== undefined && !t.personal ? (() => {
          const iFollow = (t.followers ?? []).some((f) => f.id === me.id);
          const iDo = t.assignees.some((a) => a.id === me.id);
          const canPick = !!t.can.followers && t.bucket !== 'archived';
          return (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Pressable disabled={!canPick} onPress={() => setEditing('followers')} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
                accessibilityRole={canPick ? 'button' : undefined} accessibilityLabel={`Followers: ${followersLine(t.followers, 20)}${canPick ? '. Change' : ''}`}>
                <T kind="caption" style={{ width: 64 }}>Followers</T>
                {t.followers?.length ? <AvatarStack names={t.followers.map((f) => f.name)} max={4} size={24} /> : <Ionicons name="eye-outline" size={18} color={colors.muted} />}
                <T kind="small" style={{ flex: 1 }} numberOfLines={1}>{followersLine(t.followers)}</T>
                {canPick ? <Ionicons name={t.followers?.length ? 'chevron-forward' : 'add-circle-outline'} size={t.followers?.length ? 16 : 20} color={t.followers?.length ? colors.muted : colors.green} /> : null}
              </Pressable>
              {/* Anyone who sees it may follow it themselves (not the people doing it — they hear anyway). */}
              {t.can.follow && !iDo && !canPick ? (
                <Pressable onPress={() => followMe.mutate(!iFollow)} disabled={followMe.isPending} accessibilityRole="button" hitSlop={6}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: iFollow ? colors.greenSoft : colors.bg, opacity: followMe.isPending ? 0.5 : 1 }}>
                  <Ionicons name={iFollow ? 'eye' : 'eye-outline'} size={15} color={colors.green} />
                  <T kind="label" style={{ color: colors.green }}>{iFollow ? 'Following' : 'Follow'}</T>
                </Pressable>
              ) : null}
            </View>
          );
        })() : null}
      </Card>

      {editing ? <EditPanel key={editing} t={t} start={editing} onSaved={async (n) => { setEditing(null); showToast({ text: 'Saved' }); if (n) await afterChange(n); else await q.refetch(); }} onFail={onFail} /> : null}

      {error ? <Card style={{ borderColor: colors.bad }}><T style={{ color: colors.bad }}>{error}</T></Card> : null}

      {celebrate ? (
        <Animated.View entering={ZoomIn.springify().damping(12)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.greenSoft, borderRadius: radius.lg, padding: 14 }}>
          <Ionicons name="checkmark-done-circle" size={30} color={colors.green} />
          <View style={{ flex: 1 }}>
            <T kind="h2" style={{ color: colors.green }}>Nice — task done</T>
            <T kind="small">{t.createdBy.name ? `${t.createdBy.name.split(' ')[0]} can see it’s finished.` : 'Your team can see it’s finished.'}</T>
          </View>
        </Animated.View>
      ) : null}

      {t.can.accept ? (
        <Card style={{ gap: spacing.sm, backgroundColor: colors.infoSoft, borderColor: colors.infoSoft }}>
          <T kind="bodyBold" style={{ color: colors.info }}>This task is new for you</T>
          <T kind="small">Accept it so {t.createdBy.name || 'the giver'} knows you have taken it on.</T>
          <Button label="Accept task" variant="primary" icon="hand-right-outline" loading={accept.isPending} onPress={() => accept.mutate()} />
        </Card>
      ) : null}

      {left ? (
        <Card style={{ gap: spacing.sm, backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
          <T kind="bodyBold">{left.title}</T>
          <T kind="small">{left.text}</T>
          {left.canDone ? <Button label="Mark as done" variant="primary" icon="checkmark-done-outline" loading={status.isPending} disabled={busy} onPress={() => { if (openSubs) setAsking(true); else status.mutate('done'); }} /> : null}
          {left.canGive ? (
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              {me.role !== 'admin' ? <Button label="I’ll take it over" style={{ flex: 1 }} loading={take.isPending} disabled={busy} onPress={() => take.mutate()} /> : null}
              <Button label="Give to someone" style={{ flex: 1 }} disabled={busy} onPress={() => setEditing('people')} />
            </View>
          ) : null}
        </Card>
      ) : null}

      <DatePanel key={t.id} t={t} onFail={onFail} onSaved={(next, said) => { showToast({ text: said }); void afterChange(next); }} />

      {waiting ? (
        <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
          <T kind="small">{`Waiting on ${waiting === 1 ? '1 task that is' : `${waiting} tasks that are`} not finished yet. See Linked tasks below.`}</T>
        </Card>
      ) : null}

      {t.can.status && live ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Status</T>
          <Segmented
            value={t.status === 'waiting' ? null : (t.status as 'todo' | 'in_progress' | 'done')}
            onChange={(s) => { if (busy || s === t.status) return; if (s === 'done' && openSubs) setAsking(true); else { setAsking(false); status.mutate(s); } }}
            options={PICKABLE_STATUSES.map((s) => ({ ...s, disabled: busy }))}
          />
          {asking && openSubs ? (
            <Card style={{ gap: spacing.sm }}>
              <T kind="small">{openSubs}</T>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label="Not yet" onPress={() => setAsking(false)} style={{ flex: 1 }} />
                <Button label="Yes, complete it" variant="primary" disabled={busy} onPress={finish} style={{ flex: 1 }} />
              </View>
            </Card>
          ) : null}
          {stages.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {stages.map((x) => (
                <FilterChip key={x.id} label={x.name} on={shownStage?.id === x.id} onPress={() => {
                  if (busy || shownStage?.id === x.id) return;
                  if (x.type === 'done' && t.status !== 'done' && openSubs) setAsking(true); else stage.mutate(x.id);
                }} />
              ))}
            </View>
          ) : null}
          {t.status === 'waiting' ? <T kind="small">Waiting on another task to finish first.</T> : null}
        </View>
      ) : null}

      {notes ? <Card><T>{notes}</T></Card> : null}

      <Steps t={t} onSaved={afterChange} onFail={onFail} />
      <Subtasks t={t} />
      <Files t={t} onSaved={afterChange} onFail={onFail} />
      <Links t={t} />
      <TimeCard t={t} />
      <LinkedMoney kind="task" id={t.id} code={t.code} people={[t.createdBy.id, ...t.assignees.map((a) => a.id)]} />

      <Updates task={t} />

      {history.length ? (
        <View style={{ gap: spacing.sm }}>
          <SectionTitle title="Activity" count={history.length} />
          <Card style={{ paddingVertical: 10 }}>
            {history.slice(0, more).map((h, i, a) => (
              <View key={`${h.at}-${i}`} style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ alignItems: 'center', width: 22 }}>
                  <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: i === 0 ? colors.greenSoft : colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={historyIcon(h.action) as never} size={12} color={i === 0 ? colors.green : colors.muted} />
                  </View>
                  {i < a.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: colors.line, marginVertical: 2 }} /> : null}
                </View>
                <View style={{ flex: 1, paddingBottom: i < a.length - 1 ? 12 : 0 }}>
                  <T kind="small"><T kind="label">{h.by || 'Someone'}</T>{` ${historyText(h)}`}</T>
                  <T kind="caption">{`${formatWhen(h.at)}`.replace(/, (\d)/, ' · $1')}</T>
                </View>
              </View>
            ))}
            {history.length > more ? <Button label={`Show older activity (${history.length - more} more)`} variant="ghost" onPress={() => setMore(more + 40)} /> : null}
          </Card>
        </View>
      ) : null}
    </Screen>
  );
}

/** Feature switch "Tasks" (Developer head, staff panel → Feature switches). */
export default function TaskScreen() {
  return <FeatureScreen feature="tasks" name="Tasks"><TaskScreenContent /></FeatureScreen>;
}
