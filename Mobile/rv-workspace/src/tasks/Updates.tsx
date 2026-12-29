/**
 * A task's updates (comments): write one with @mentions and up to 10 files,
 * edit or delete your own while the server allows it, react, and give a
 * comment to someone to act on. Never optimistic: the list changes when the
 * server answers, with the server's own copy of the comment.
 */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { ApiError, errorMessage, tasksApi, type Frame } from '../api';
import type { Comment, Task } from '../api/tasks';
import { assignable, canChange, hasReacted, putComment, QUICK_REACTIONS } from '../lib/comments';
import { formatWhen } from '../lib/dates';
import { newClientId } from '../lib/device';
import { insertMention, mentionIds, mentionQuery, type Picked } from '../lib/mentions';
import { loaded } from '../lib/queryState';
import { notesForEditing, richTextToPlain, textForSaving } from '../lib/richText';
import { COMMENT_FILES_MAX } from '../lib/taskFiles';
import { SUMMARY_KEY } from '../work/keys';
import { colors, font, radius, spacing } from '../theme';
import { Button, Card, ErrorState, T } from '../ui';
import { Avatar, FilterChip, SearchBar, SectionTitle } from '../ui/premium';
import { Pressable, Text } from '../ui/selectable';
import { ASSIGNED_COMMENTS_KEY, commentsKey, mentionableKey, TASKS_ROOT, taskKey } from './keys';
import { FileList, PickedList, PickTaskFiles } from './TaskFiles';

const input = { minHeight: 56, fontFamily: font.regular, fontSize: 15, color: colors.ink, textAlignVertical: 'top' } as const;

function useMentionable(taskId: string, enabled: boolean) {
  return useQuery({ queryKey: mentionableKey(taskId), queryFn: () => tasksApi.mentionable(taskId), enabled, staleTime: 5 * 60_000 });
}

function Small({ label, icon, onPress, disabled, tone }: { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void; disabled?: boolean; tone?: 'bad' }) {
  const color = tone === 'bad' ? colors.bad : colors.ink2;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, opacity: disabled ? 0.5 : 1 }}>
      <Ionicons name={icon} size={14} color={color} /><T kind="caption" style={{ color }}>{label}</T>
    </Pressable>
  );
}

function OneComment({ taskId, c, canComment }: { taskId: string; c: Comment; canComment: boolean }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'' | 'edit' | 'delete' | 'react' | 'assign'>('');
  // Kept here, so a refresh of the list never touches what is being typed.
  const [draft, setDraft] = useState('');
  const [find, setFind] = useState('');
  const [error, setError] = useState('');
  const people = useMentionable(taskId, mode === 'assign');
  const save = useMutation({
    mutationFn: (run: () => Promise<Comment>) => run(),
    meta: { haptic: true },
    onSuccess: (next) => {
      qc.setQueryData(commentsKey(taskId), putComment(next));
      setMode('');
      setError('');
      if (next.deleted) void qc.invalidateQueries({ queryKey: taskKey(taskId), exact: true });
      void qc.invalidateQueries({ queryKey: ASSIGNED_COMMENTS_KEY });
      void qc.invalidateQueries({ queryKey: SUMMARY_KEY });
    },
    onError: (e) => {
      setError(errorMessage(e));
      // Deleted, or the time to edit is over: show what it is now.
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) void qc.invalidateQueries({ queryKey: commentsKey(taskId) });
    },
  });
  const run = (fn: () => Promise<Comment>) => { if (!save.isPending) save.mutate(fn); };
  const mine = canChange(c);
  const edit = notesForEditing(c.text);
  const a = c.assignment;
  const open = (m: typeof mode) => { setError(''); setMode(mode === m ? '' : m); };

  return (
    <Animated.View entering={FadeIn} style={{ flexDirection: 'row', gap: 10 }}>
      <Avatar name={c.by.name || '?'} size={32} />
      <View style={{ flex: 1, backgroundColor: c.mine ? colors.greenSoft : colors.card, borderWidth: 1, borderColor: c.mine ? colors.greenSoft : colors.line, borderRadius: radius.md, borderTopLeftRadius: 4, padding: 10, gap: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T kind="label" style={{ flexShrink: 1 }}>{c.by.name || 'Someone'}</T>
          <T kind="caption">{`${formatWhen(c.createdAt)}${c.editedAt && !c.deleted ? ' · edited' : ''}`}</T>
        </View>
        {c.deleted ? <T kind="small">This comment was deleted.</T> : mode === 'edit' ? (
          <View style={{ gap: spacing.sm }}>
            <TextInput value={draft} onChangeText={setDraft} multiline maxLength={20000} autoFocus style={input} accessibilityLabel="Edit your comment" />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Cancel" disabled={save.isPending} onPress={() => setMode('')} style={{ flex: 1 }} />
              <Button label="Save" variant="primary" loading={save.isPending} disabled={!draft.trim()} onPress={() => run(() => tasksApi.editComment(taskId, c.id, textForSaving(c.text, draft)))} style={{ flex: 1 }} />
            </View>
          </View>
        ) : c.text ? <T>{richTextToPlain(c.text)}</T> : null}
        {c.deleted ? null : <FileList files={c.files} />}

        {a && !c.deleted ? (
          <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6 }}>
            <T kind="small">{a.resolvedAt ? `Resolved${a.resolvedBy ? ` by ${a.resolvedBy}` : ''} · was given to ${a.to.name || 'someone'}` : `For ${a.to.name || 'someone'} to act on${a.by.name ? `, from ${a.by.name}` : ''}`}</T>
            {a.canChange ? (
              <View style={{ flexDirection: 'row', gap: spacing.lg }}>
                <Small label={a.resolvedAt ? 'Open again' : 'Mark resolved'} icon={a.resolvedAt ? 'refresh' : 'checkmark-circle-outline'} disabled={save.isPending} onPress={() => run(() => tasksApi.resolveComment(taskId, c.id, !a.resolvedAt))} />
                <Small label="Take back" icon="close" disabled={save.isPending} onPress={() => run(() => tasksApi.assignComment(taskId, c.id, null))} />
              </View>
            ) : null}
          </View>
        ) : null}

        {!c.deleted && c.reactions?.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {c.reactions.map((r) => (
              <Pressable key={r.emoji} disabled={!canComment || save.isPending} onPress={() => run(() => tasksApi.react(taskId, c.id, r.emoji, !r.mine))}
                accessibilityRole="button" accessibilityState={{ selected: r.mine }} accessibilityLabel={`${r.emoji} ${r.count}: ${r.names.join(', ')}`}
                style={{ flexDirection: 'row', gap: 4, borderRadius: radius.pill, borderWidth: 1, borderColor: r.mine ? colors.green : colors.line, backgroundColor: colors.card, paddingHorizontal: 9, paddingVertical: 4 }}>
                <Text style={{ fontSize: 13 }}>{r.emoji}</Text><T kind="caption">{r.count}</T>
              </Pressable>
            ))}
          </View>
        ) : null}

        {!c.deleted && mode !== 'edit' && (canComment || mine) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg }}>
            {canComment ? <Small label="React" icon="happy-outline" onPress={() => open('react')} /> : null}
            {canComment && !a ? <Small label="Give to someone" icon="person-add-outline" onPress={() => open('assign')} /> : null}
            {mine && edit.editable ? <Small label="Edit" icon="create-outline" onPress={() => { setDraft(edit.text); open('edit'); }} /> : null}
            {mine ? <Small label="Delete" icon="trash-outline" tone="bad" onPress={() => open('delete')} /> : null}
          </View>
        ) : null}
        {mode === 'react' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {QUICK_REACTIONS.map((e) => (
              <Pressable key={e} disabled={save.isPending} onPress={() => run(() => tasksApi.react(taskId, c.id, e, !hasReacted(c, e)))} accessibilityRole="button" accessibilityLabel={`React ${e}`}
                style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: colors.bg }}>
                <Text style={{ fontSize: 20 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {mode === 'delete' ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="small">Delete this comment?</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Keep" disabled={save.isPending} onPress={() => setMode('')} style={{ flex: 1 }} />
              <Button label="Delete" variant="danger" loading={save.isPending} onPress={() => run(() => tasksApi.deleteComment(taskId, c.id))} style={{ flex: 1 }} />
            </View>
          </View>
        ) : null}
        {mode === 'assign' ? (
          <View style={{ gap: spacing.sm }}>
            <SearchBar value={find} onChange={setFind} placeholder="Who should act on it?" />
            {people.data ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {assignable(people.data).filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 12).map((p) => (
                  <FilterChip key={p.id} label={p.name} on={false} onPress={() => run(() => tasksApi.assignComment(taskId, c.id, p.id))} />
                ))}
              </View>
            ) : <T kind="small">{people.error ? errorMessage(people.error) : 'Loading people…'}</T>}
          </View>
        ) : null}
        {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      </View>
    </Animated.View>
  );
}

export function Updates({ task }: { task: Pick<Task, 'id' | 'personal' | 'can'> }) {
  const taskId = task.id;
  const canComment = task.can.comment;
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Frame[]>([]);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [error, setError] = useState<string | null>(null);
  // One id per update being written: a retry after a lost reply is the same update.
  const clientId = useRef(newClientId());
  const asking = mentionQuery(text);
  const people = useMentionable(taskId, canComment && asking !== null);
  const suggestions = asking === null ? [] : (people.data?.people ?? []).filter((p) => p.name.toLowerCase().includes(asking.toLowerCase())).slice(0, 5);

  const q = useInfiniteQuery({
    queryKey: commentsKey(taskId),
    queryFn: ({ pageParam }) => tasksApi.comments(taskId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const send = useMutation({
    mutationFn: () => tasksApi.addComment(taskId, { text, clientId: clientId.current, files, mentions: mentionIds(text, picked) }),
    meta: { haptic: true },
    onSuccess: async () => {
      setText(''); setFiles([]); setPicked([]); setError(null);
      clientId.current = newClientId();
      // The task too: a mention can add a follower, and lists show the comment count.
      await Promise.all([qc.invalidateQueries({ queryKey: commentsKey(taskId) }), qc.invalidateQueries({ queryKey: taskKey(taskId), exact: true }), qc.invalidateQueries({ queryKey: TASKS_ROOT })]);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const v = loaded(q);
  const rows = v.kind === 'ready' ? v.data.pages.flatMap((p) => p.comments) : [];
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Updates" count={rows.length || undefined} />
      {canComment ? (
        <Card style={{ gap: spacing.sm }}>
          <TextInput
            value={text}
            onChangeText={setText}
            editable={!send.isPending}
            placeholder={task.personal ? 'Write a note to yourself' : 'Write an update. Type @ to mention someone'}
            placeholderTextColor={colors.muted}
            multiline
            maxLength={20000}
            style={input}
            accessibilityLabel="Update text"
          />
          {suggestions.length ? (
            <Animated.View entering={FadeInDown.duration(150)} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 4 }}>
              {suggestions.map((p) => (
                <Pressable key={p.id} onPress={() => { setText(insertMention(text, p.name)); setPicked([...picked, { id: p.id, name: p.name }]); }}
                  accessibilityRole="button" accessibilityLabel={`Mention ${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
                  <Avatar name={p.name} size={26} /><T kind="bodyBold">{p.name}</T>{p.onTask === false ? <T kind="caption">will follow</T> : null}
                </Pressable>
              ))}
            </Animated.View>
          ) : null}
          <PickedList files={files} onChange={setFiles} disabled={send.isPending} />
          <PickTaskFiles files={files} onChange={setFiles} max={COMMENT_FILES_MAX} disabled={send.isPending} />
          {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
          <Button label="Send" icon="send" variant="primary" loading={send.isPending} disabled={!text.trim() && !files.length} onPress={() => send.mutate()} />
        </Card>
      ) : null}

      {v.kind === 'loading' ? <Card><T kind="small">Loading updates…</T></Card> : v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : rows.length ? (
        <View style={{ gap: spacing.sm }}>
          {rows.map((c) => <OneComment key={c.id} taskId={taskId} c={c} canComment={canComment} />)}
          {q.hasNextPage ? <Button label="Older updates" variant="ghost" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
        </View>
      ) : (
        <T kind="small">No updates yet. Be the first to post one.</T>
      )}
    </View>
  );
}
