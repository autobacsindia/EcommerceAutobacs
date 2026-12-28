/**
 * One task (Linear / ClickUp style): title and facts, accept, status, edit
 * (due date, priority, who does it — when the server says `can.edit`), who
 * follows it (followers hear about its updates and comments without doing it), steps
 * with a progress bar (tick + add), sub-tasks, photos, updates with
 * @mentions and a photo, and the activity timeline.
 *
 * Every change goes to the server first and the screen shows the server's
 * answer — nothing optimistic. A change someone else made first comes back
 * 409; the screen reloads and says so. `?edit=people` (from a swipe's
 * Reassign) opens the people editor straight away.
 */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn, FadeInDown, ZoomIn } from 'react-native-reanimated';
import { ApiError, errorMessage, tasksApi, type Assignee, type Frame, type Task } from '../../src/api';
import { PICKABLE_STATUSES } from '../../src/api/tasks';
import { newClientId } from '../../src/lib/device';
import { addDays, formatDay, formatWhen, istDate } from '../../src/lib/dates';
import { historyIcon, historyText } from '../../src/lib/history';
import { insertMention, mentionIds, mentionQuery, type Picked } from '../../src/lib/mentions';
import { followerCandidates, followerChange, followersLine, isImage } from '../../src/lib/tasks';
import { DEFAULT_TASK_RULES, dueCheck, dueRequired } from '../../src/lib/taskDueRules';
import { useMe } from '../../src/auth/session';
import { AuthImage } from '../../src/tasks/AuthImage';
import { PhotoTaker } from '../../src/tasks/PhotoTaker';
import { ChoosePhotoButton } from '../../src/ui/Attachments';
import { DatePanel } from '../../src/tasks/DatePanel';
import { dueWords } from '../../src/tasks/TaskCard';
import { commentsKey, PEOPLE_KEY, subtasksKey, TASK_RULES_KEY, TASKS_ROOT, taskKey } from '../../src/tasks/keys';
import { SUMMARY_KEY } from '../../src/work/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, Segmented, T, type Tone } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton } from '../../src/ui/kit';
import { Avatar, AvatarStack, FilterChip, ProgressBar, SearchBar, SectionTitle } from '../../src/ui/premium';
import { showToast } from '../../src/ui/toast';
import { loaded } from '../../src/lib/queryState';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable } from '../../src/ui/selectable';

/** HTML notes from the panel's editor → plain lines for the phone. */
const plain = (html: string) =>
  html.replace(/<\/(p|li|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();

const when = (iso: string) => formatWhen(iso);
const STATUS_TONE: Record<Task['status'], Tone> = { todo: 'grey', in_progress: 'info', waiting: 'warn', done: 'ok' };
const PRIORITIES: { value: Task['priority']; label: string }[] = [
  { value: 'urgent', label: 'Urgent' }, { value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' },
];

function usePeople(enabled: boolean) {
  return useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), enabled, staleTime: 10 * 60_000 });
}

// ── updates (comments) with @mentions ───────────────────────────────────────

function Updates({ taskId, canComment }: { taskId: string; canComment: boolean }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Frame | null>(null);
  const [camera, setCamera] = useState(false);
  const [pickProblem, setPickProblem] = useState('');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [error, setError] = useState<string | null>(null);
  // One id per update being written: a retry after a lost reply is the same update.
  const clientId = useRef(newClientId());
  const asking = mentionQuery(text);
  const people = usePeople(canComment && asking !== null);
  const suggestions = asking === null ? [] : (people.data ?? []).filter((p) => p.name.toLowerCase().includes(asking.toLowerCase())).slice(0, 5);

  const q = useInfiniteQuery({
    queryKey: commentsKey(taskId),
    queryFn: ({ pageParam }) => tasksApi.comments(taskId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const send = useMutation({
    mutationFn: () => tasksApi.addComment(taskId, { text, clientId: clientId.current, photo, mentions: mentionIds(text, picked) }),
    meta: { haptic: true },
    onSuccess: async () => {
      setText(''); setPhoto(null); setPicked([]); setError(null);
      clientId.current = newClientId();
      await qc.invalidateQueries({ queryKey: commentsKey(taskId) });
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const rows = q.data?.pages.flatMap((p) => p.comments) ?? [];
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Updates" count={rows.length || undefined} />
      {canComment ? (
        <Card style={{ gap: spacing.sm }}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Write an update — type @ to mention someone"
            placeholderTextColor={colors.muted}
            multiline
            maxLength={4000}
            style={{ minHeight: 56, fontFamily: font.regular, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }}
            accessibilityLabel="Update text"
          />
          {suggestions.length ? (
            <Animated.View entering={FadeInDown.duration(150)} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 4 }}>
              {suggestions.map((p) => (
                <Pressable key={p.id} onPress={() => { setText(insertMention(text, p.name)); setPicked([...picked, { id: p.id, name: p.name }]); }}
                  accessibilityRole="button" accessibilityLabel={`Mention ${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
                  <Avatar name={p.name} size={26} /><T kind="bodyBold">{p.name}</T><T kind="caption">{p.teamLabel}</T>
                </Pressable>
              ))}
            </Animated.View>
          ) : null}
          {photo ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <AuthImage url={photo.uri} style={{ width: 64, height: 64 }} />
              <Button label="Remove photo" variant="ghost" onPress={() => setPhoto(null)} />
            </View>
          ) : null}
          {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
          {pickProblem ? <T kind="small" style={{ color: colors.bad }}>{pickProblem}</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label={photo ? 'Retake' : 'Photo'} icon="camera-outline" onPress={() => setCamera(true)} style={{ flex: 1 }} />
            <ChoosePhotoButton label="Gallery" onPhoto={setPhoto} onProblem={setPickProblem} style={{ flex: 1 }} />
            <Button label="Send" icon="send" variant="primary" loading={send.isPending} disabled={!text.trim() && !photo} onPress={() => send.mutate()} style={{ flex: 1 }} />
          </View>
          <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={setPhoto} />
        </Card>
      ) : null}

      {q.data === undefined && !q.error ? <Card><T kind="small">Loading updates…</T></Card> : q.data === undefined ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : rows.length ? (
        <View style={{ gap: spacing.sm }}>
          {rows.map((c) => (
            <Animated.View key={c.id} entering={FadeIn} style={{ flexDirection: 'row', gap: 10 }}>
              <Avatar name={c.by.name || '?'} size={32} />
              <View style={{ flex: 1, backgroundColor: c.mine ? colors.greenSoft : colors.card, borderWidth: 1, borderColor: c.mine ? colors.greenSoft : colors.line, borderRadius: radius.md, borderTopLeftRadius: 4, padding: 10, gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <T kind="label">{c.by.name || 'Someone'}</T>
                  <T kind="caption">{when(c.createdAt)}</T>
                </View>
                {c.deleted ? <T kind="small">Deleted</T> : c.text ? <T>{c.text}</T> : null}
                {c.files.filter(isImage).length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                    {c.files.filter(isImage).map((f) => <AuthImage key={f.url} url={f.url} />)}
                  </View>
                ) : null}
                {c.files.filter((f) => !isImage(f)).map((f) => (
                  <View key={f.url} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="document-attach-outline" size={15} color={colors.muted} /><T kind="small">{f.name}</T>
                  </View>
                ))}
              </View>
            </Animated.View>
          ))}
          {q.hasNextPage ? <Button label="Older updates" variant="ghost" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
        </View>
      ) : (
        <T kind="small">No updates yet. Be the first to post one.</T>
      )}
    </View>
  );
}

// ── edit panel (date / priority / people) ───────────────────────────────────

type EditTab = 'date' | 'priority' | 'people' | 'followers';

function EditPanel({ t, start, onSaved, onFail }: { t: Task; start: Exclude<EditTab, 'priority'>; onSaved: (n: Task | null) => void; onFail: (e: unknown) => void }) {
  const today = istDate();
  const [tab, setTab] = useState<EditTab>(start);
  const [day, setDay] = useState(t.dueOn ?? '');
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
    { value: 'date', label: 'Due date' }, { value: 'priority', label: 'Priority' }, { value: 'people', label: 'People' },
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
            {tooLate ? <T kind="small" style={{ color: colors.bad }}>{tooLate}</T> : null}
            {needsDate ? <T kind="caption">{t.repeat ? 'A repeating task' : 'A task that has started'} must keep a due date, so it can be moved but not removed.</T> : null}
            <T kind="caption">A date far away may need your head’s OK — the server will say.</T>
            <Button label={day ? `Set due ${formatDay(day)}` : 'Remove the due date'} variant="primary" loading={save.isPending} disabled={(day || null) === t.dueOn || !!tooLate || (needsDate && !day)} onPress={() => save.mutate({ dueOn: day || null, ...(day ? {} : { dueTime: null }) })} />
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
  const subs = useQuery({ queryKey: subtasksKey(id), queryFn: () => tasksApi.subtasks(id), enabled: !!id, retry: 0 });
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Exclude<EditTab, 'priority'> | null>(edit === 'people' ? 'people' : edit === 'followers' ? 'followers' : null);
  const me = useMe();
  const [step, setStep] = useState('');
  const [celebrate, setCelebrate] = useState(false);

  async function afterChange(next: Task) {
    qc.setQueryData(taskKey(id), next);
    setError(null);
    await Promise.all([qc.invalidateQueries({ queryKey: TASKS_ROOT }), qc.invalidateQueries({ queryKey: SUMMARY_KEY })]);
  }
  async function onFail(e: unknown) {
    setError(errorMessage(e));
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
  const accept = useMutation({ mutationFn: () => tasksApi.accept(q.data!), meta: { haptic: true }, onSuccess: afterChange, onError: onFail });
  const tick = useMutation({
    mutationFn: ({ itemId, done }: { itemId: string; done: boolean }) => tasksApi.tickStep(id, itemId, done),
    onSuccess: afterChange,
    onError: onFail,
  });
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
  const addStep = useMutation({
    mutationFn: (text: string) => tasksApi.addStep(id, text),
    meta: { haptic: true },
    onSuccess: async (next) => { setStep(''); await afterChange(next); },
    onError: onFail,
  });

  // A failed refetch keeps the task and any comment being typed.
  const v = loaded(q);
  if (v.kind === 'loading') return <DetailSkeleton />;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const t = v.data;
  const notes = plain(t.description || '');
  const busy = status.isPending || accept.isPending;
  const due = dueWords(t);
  const history = t.history ?? [];

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void Promise.all([q.refetch(), subs.refetch(), qc.invalidateQueries({ queryKey: commentsKey(id) })])}>
      <Stack.Screen
        options={{
          title: t.code,
          headerRight: t.can.edit && t.bucket === 'open' ? () => (
            <Pressable onPress={() => setEditing(editing ? null : 'date')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Edit date, priority or people">
              <Ionicons name={editing ? 'close' : 'create-outline'} size={22} color={colors.ink} />
            </Pressable>
          ) : undefined,
        }}
      />

      <View style={{ gap: 8 }}>
        <T kind="h1" style={{ fontSize: 22, lineHeight: 28 }}>{t.title}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={t.statusLabel} tone={STATUS_TONE[t.status]} />
          {t.priority !== 'normal' ? <Chip label={t.priorityLabel} tone={t.priority === 'low' ? 'grey' : 'bad'} icon="flag" /> : null}
          {due ? <Chip label={due.text} tone={due.tone === 'bad' ? 'bad' : due.tone === 'warn' ? 'warn' : 'grey'} icon="calendar-outline" /> : null}
        </View>
      </View>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <T kind="caption" style={{ width: 64 }}>From</T>
          <Avatar name={t.createdBy.name || '?'} size={24} />
          <T kind="bodyBold">{t.createdBy.name || 'Your team'}</T>
        </View>
        <Pressable disabled={!t.can.edit} onPress={() => setEditing('people')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole={t.can.edit ? 'button' : undefined}>
          <T kind="caption" style={{ width: 64 }}>For</T>
          <AvatarStack names={t.assignees.map((a) => a.name)} max={4} size={24} />
          <T kind="small" style={{ flex: 1 }} numberOfLines={1}>{t.assignees.map((a) => a.name).join(', ')}</T>
          {t.can.edit ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
        </Pressable>
        <Pressable disabled={!t.can.edit} onPress={() => setEditing('date')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole={t.can.edit ? 'button' : undefined}>
          <T kind="caption" style={{ width: 64 }}>Due</T>
          <Ionicons name="calendar-outline" size={18} color={due?.tone === 'bad' ? colors.bad : colors.muted} />
          <T kind="small" style={{ flex: 1 }}>{t.dueOn ? `${formatDay(t.dueOn)}${t.dueTime ? `, ${t.dueTime}` : ''}` : 'No date'}</T>
          {t.can.edit ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
        </Pressable>
        {t.followers !== undefined ? (() => {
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

      <DatePanel key={t.rev} t={t} onFail={onFail} onSaved={(next, said) => { showToast({ text: said }); void afterChange(next); }} />

      {t.can.status && t.bucket !== 'archived' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Status</T>
          <Segmented
            value={t.status === 'waiting' ? null : (t.status as 'todo' | 'in_progress' | 'done')}
            onChange={(s) => { if (!busy && s !== t.status) status.mutate(s); }}
            options={PICKABLE_STATUSES.map((s) => ({ ...s, disabled: busy }))}
          />
          {t.status === 'waiting' ? <T kind="small">Waiting on another task to finish first.</T> : null}
        </View>
      ) : null}

      {notes ? <Card><T>{notes}</T></Card> : null}

      {t.checklistItems.length || t.can.checklist ? (
        <View style={{ gap: spacing.sm }}>
          <SectionTitle title="Steps" count={t.checklist.total || undefined} />
          <Card style={{ gap: 4 }}>
            {t.checklist.total ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <ProgressBar value={t.checklist.done / t.checklist.total} />
                <T kind="caption">{`${t.checklist.done}/${t.checklist.total}`}</T>
              </View>
            ) : null}
            {t.checklistItems.map((c) => (
              <Pressable
                key={c.id}
                disabled={!t.can.checklist || tick.isPending}
                onPress={() => tick.mutate({ itemId: c.id, done: !c.done })}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: c.done, disabled: !t.can.checklist }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 8, opacity: tick.isPending && tick.variables?.itemId === c.id ? 0.5 : 1 }}
              >
                <Ionicons name={c.done ? 'checkbox' : 'square-outline'} size={22} color={c.done ? colors.green : colors.muted} />
                <T style={[{ flex: 1 }, c.done && { textDecorationLine: 'line-through', color: colors.muted }]}>{c.text}</T>
              </Pressable>
            ))}
            {t.can.checklist && t.bucket === 'open' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingTop: 4 }}>
                <Ionicons name="add" size={22} color={colors.green} />
                <TextInput
                  value={step}
                  onChangeText={setStep}
                  placeholder="Add a step"
                  placeholderTextColor={colors.muted}
                  maxLength={200}
                  editable={!addStep.isPending}
                  onSubmitEditing={() => { if (step.trim()) addStep.mutate(step.trim()); }}
                  returnKeyType="done"
                  style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 6 }}
                  accessibilityLabel="Add a step"
                />
              </View>
            ) : null}
          </Card>
        </View>
      ) : null}

      {subs.data?.subtasks.length ? (
        <View style={{ gap: spacing.sm }}>
          <SectionTitle title="Sub-tasks" count={subs.data.total} right={<T kind="caption">{`${subs.data.done} done`}</T>} />
          <Card style={{ gap: 2, paddingVertical: 6 }}>
            {subs.data.subtasks.map((s) => (
              <Pressable key={s.id} disabled={!s.canOpen} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: s.id } })}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }} accessibilityRole={s.canOpen ? 'button' : undefined}>
                <Ionicons name={s.status === 'done' ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={s.status === 'done' ? colors.green : colors.muted} />
                <View style={{ flex: 1 }}>
                  <T style={s.status === 'done' ? { textDecorationLine: 'line-through', color: colors.muted } : undefined} numberOfLines={2}>{s.title}</T>
                  <T kind="caption">{`${s.code}${s.assignees.length ? ` · ${s.assignees.map((a) => a.name).join(', ')}` : ''}${s.canOpen ? '' : ' · not yours to open'}`}</T>
                </View>
                {s.canOpen ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
              </Pressable>
            ))}
          </Card>
        </View>
      ) : null}

      {t.files.filter(isImage).length ? (
        <View style={{ gap: spacing.sm }}>
          <SectionTitle title="Photos" count={t.files.filter(isImage).length} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {t.files.filter(isImage).map((f) => <AuthImage key={f.url} url={f.url} style={{ borderRadius: radius.md }} />)}
          </View>
        </View>
      ) : null}

      <Updates taskId={t.id} canComment={t.can.comment} />

      {history.length ? (
        <View style={{ gap: spacing.sm }}>
          <SectionTitle title="Activity" />
          <Card style={{ paddingVertical: 10 }}>
            {history.slice(0, 20).map((h, i, a) => (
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
            {history.length > 20 ? <T kind="caption" style={{ textAlign: 'center', marginTop: 6 }}>{`Older activity is on RV web (${history.length - 20} more).`}</T> : null}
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
