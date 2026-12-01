/**
 * One task: what it is, accept it, move it (To do / In progress / Done), tick
 * its steps, and talk about it (comment + one photo). Every change goes to the
 * server first and the screen shows the server's answer — nothing optimistic.
 * A change someone else made first comes back 409; the screen reloads.
 */
import { useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, tasksApi, type Frame, type Task } from '../../src/api';
import { PICKABLE_STATUSES } from '../../src/api/tasks';
import { newClientId } from '../../src/lib/device';
import { formatTime, formatDay } from '../../src/lib/dates';
import { dueLabel, isImage } from '../../src/lib/tasks';
import { AuthImage } from '../../src/tasks/AuthImage';
import { PhotoTaker } from '../../src/tasks/PhotoTaker';
import { commentsKey, JOBS_KEY, MY_TASKS_KEY, taskKey } from '../../src/tasks/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Li, Loading, Screen, Segmented, T } from '../../src/ui';

/** HTML notes from the panel's editor → plain lines for the phone. */
const plain = (html: string) =>
  html.replace(/<\/(p|li|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();

function when(iso: string): string {
  const day = new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return `${formatDay(day)}, ${formatTime(iso)}`;
}

function Comments({ taskId, canComment }: { taskId: string; canComment: boolean }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Frame | null>(null);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id per comment being written: a retry after a lost reply is the same comment.
  const clientId = useRef(newClientId());

  const q = useInfiniteQuery({
    queryKey: commentsKey(taskId),
    queryFn: ({ pageParam }) => tasksApi.comments(taskId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const send = useMutation({
    mutationFn: () => tasksApi.addComment(taskId, { text, clientId: clientId.current, photo }),
    meta: { haptic: true },
    onSuccess: async () => {
      setText('');
      setPhoto(null);
      setError(null);
      clientId.current = newClientId();
      await qc.invalidateQueries({ queryKey: commentsKey(taskId) });
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const rows = q.data?.pages.flatMap((p) => p.comments) ?? [];
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="h2">Updates</T>
      {canComment ? (
        <Card style={{ gap: spacing.sm }}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Write an update"
            placeholderTextColor={colors.muted}
            multiline
            maxLength={4000}
            style={{ minHeight: 64, fontFamily: font.regular, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }}
            accessibilityLabel="Update text"
          />
          {photo ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <AuthImage url={photo.uri} style={{ width: 64, height: 64 }} />
              <Button label="Remove photo" variant="ghost" onPress={() => setPhoto(null)} />
            </View>
          ) : null}
          {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Button label={photo ? 'Retake photo' : 'Add photo'} onPress={() => setCamera(true)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Send"
                variant="primary"
                loading={send.isPending}
                disabled={!text.trim() && !photo}
                onPress={() => send.mutate()}
              />
            </View>
          </View>
          <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={setPhoto} />
        </Card>
      ) : null}

      {q.isPending ? <Loading /> : q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((c, i) => (
            <Li key={c.id} last={i === rows.length - 1 && !q.hasNextPage}>
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <T kind="label">{c.by.name || 'Someone'}</T>
                  <T kind="caption">{when(c.createdAt)}</T>
                </View>
                {c.deleted ? <T kind="small">Deleted</T> : c.text ? <T>{c.text}</T> : null}
                {c.files.filter(isImage).length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                    {c.files.filter(isImage).map((f) => <AuthImage key={f.url} url={f.url} />)}
                  </View>
                ) : null}
                {c.files.filter((f) => !isImage(f)).map((f) => <T key={f.url} kind="small">📎 {f.name}</T>)}
              </View>
            </Li>
          ))}
          {q.hasNextPage ? <Button label="Older updates" variant="ghost" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
        </Card>
      ) : (
        <T kind="small">No updates yet.</T>
      )}
    </View>
  );
}

export default function TaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: taskKey(id), queryFn: () => tasksApi.task(id), enabled: !!id });
  const [error, setError] = useState<string | null>(null);

  async function afterChange(next: Task) {
    qc.setQueryData(taskKey(id), next);
    setError(null);
    await Promise.all([qc.invalidateQueries({ queryKey: MY_TASKS_KEY }), qc.invalidateQueries({ queryKey: JOBS_KEY })]);
  }
  async function onFail(e: unknown) {
    setError(errorMessage(e));
    // Someone changed it first (409): show them what it is now.
    if (e instanceof ApiError && e.status === 409) await q.refetch();
  }
  const status = useMutation({ mutationFn: (s: Task['status']) => tasksApi.setStatus(q.data!, s as never), meta: { haptic: true }, onSuccess: afterChange, onError: onFail });
  const accept = useMutation({ mutationFn: () => tasksApi.accept(q.data!), meta: { haptic: true }, onSuccess: afterChange, onError: onFail });
  const tick = useMutation({
    mutationFn: ({ itemId, done }: { itemId: string; done: boolean }) => tasksApi.tickStep(id, itemId, done),
    onSuccess: afterChange,
    onError: onFail,
  });

  if (q.isPending) return <Screen><Loading /></Screen>;
  if (q.error) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const t = q.data;
  const notes = plain(t.description || '');
  const busy = status.isPending || accept.isPending;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: t.code }} />
      <View style={{ gap: 6 }}>
        <T kind="h1">{t.title}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={t.statusLabel} tone={t.status === 'done' ? 'ok' : t.status === 'in_progress' ? 'info' : t.status === 'waiting' ? 'warn' : 'grey'} />
          {t.priority !== 'normal' ? <Chip label={t.priorityLabel} tone={t.priority === 'low' ? 'grey' : 'bad'} /> : null}
          {dueLabel(t) ? <Chip label={dueLabel(t)} tone={t.overdue ? 'bad' : 'grey'} icon="calendar-outline" /> : null}
        </View>
        <T kind="small">From {t.createdBy.name || 'your team'}{t.assignees.length ? ` · For ${t.assignees.map((a) => a.name).join(', ')}` : ''}</T>
      </View>

      {error ? <Card style={{ borderColor: colors.bad }}><T style={{ color: colors.bad }}>{error}</T></Card> : null}

      {t.can.accept ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">This task is new for you</T>
          <T kind="small">Accept it so {t.createdBy.name || 'the giver'} knows you have taken it on. To ask for another date, use the staff panel.</T>
          <Button label="Accept task" variant="primary" loading={accept.isPending} onPress={() => accept.mutate()} />
        </Card>
      ) : null}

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

      {t.checklistItems.length ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="h2">{`Steps (${t.checklist.done}/${t.checklist.total})`}</T>
          <Card style={{ paddingVertical: 4 }}>
            {t.checklistItems.map((c, i) => (
              <Pressable
                key={c.id}
                disabled={!t.can.checklist || tick.isPending}
                onPress={() => tick.mutate({ itemId: c.id, done: !c.done })}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: c.done, disabled: !t.can.checklist }}
              >
                <Li last={i === t.checklistItems.length - 1}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 }}>
                    <Ionicons name={c.done ? 'checkbox' : 'square-outline'} size={22} color={c.done ? colors.green : colors.muted} />
                    <T style={[{ flex: 1 }, c.done && { textDecorationLine: 'line-through', color: colors.muted }]}>{c.text}</T>
                  </View>
                </Li>
              </Pressable>
            ))}
          </Card>
        </View>
      ) : null}

      {t.files.filter(isImage).length ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="h2">Photos</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {t.files.filter(isImage).map((f) => <AuthImage key={f.url} url={f.url} style={{ borderRadius: radius.md }} />)}
          </View>
        </View>
      ) : null}

      <Comments taskId={t.id} canComment={t.can.comment} />
    </Screen>
  );
}
