/**
 * Time on a task: one running timer per person (starting it here stops the
 * other one, on the server), time added by hand, and everyone's entries. The
 * totals are the server's.
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, taskToolsApi, type Task } from '../api';
import type { TimeEntry, TimeInput } from '../api/taskTools';
import { addDays, formatDay, istDate } from '../lib/dates';
import { newClientId } from '../lib/device';
import { durationProblem, formatClock, formatDuration, minutesText, parseDuration, TIME_NOTE_MAX, TIME_PAST_DAYS } from '../lib/taskDetails';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { SectionTitle } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { TASKS_ROOT, timeKey, TIMER_KEY } from './keys';

export const useTimer = () => useQuery({ queryKey: TIMER_KEY, queryFn: () => taskToolsApi.timer(), staleTime: 30_000, retry: 0 });

/** Seconds since the server's answer, ticking on screen. */
function Clock({ seconds, at }: { seconds: number; at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  return <T kind="bodyBold">{formatClock(seconds + Math.max(0, (now - at) / 1000))}</T>;
}

function EntryForm({ entry, busy, onSave, onCancel }: { entry?: TimeEntry; busy: boolean; onSave: (i: TimeInput) => void; onCancel: () => void }) {
  const today = istDate();
  const [text, setText] = useState(entry ? minutesText(Math.max(1, Math.round(entry.seconds / 60))) : '');
  const [on, setOn] = useState(entry?.day ?? today);
  const [note, setNote] = useState(entry?.note ?? '');
  const minutes = parseDuration(text);
  const problem = text.trim() ? durationProblem(minutes) : '';
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="How long" value={text} onChangeText={setText} placeholder="e.g. 45, 1h 30m or 1:30" autoCapitalize="none" maxLength={12} error={problem || undefined} />
      <DateField label="Day" value={on} onChange={setOn} min={addDays(today, -TIME_PAST_DAYS)} max={today} />
      <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={TIME_NOTE_MAX} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" disabled={busy} onPress={onCancel} style={{ flex: 1 }} />
        <Button label="Save" variant="primary" loading={busy} disabled={!text.trim() || !!problem} onPress={() => onSave({ minutes: minutes!, on, note: note.trim() })} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

export function TimeCard({ t }: { t: Task }) {
  const qc = useQueryClient();
  const timer = useTimer();
  const q = useInfiniteQuery({
    queryKey: timeKey(t.id),
    queryFn: ({ pageParam }) => taskToolsApi.time(t.id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    retry: 0,
  });
  const [form, setForm] = useState<string | null>(null);
  const [error, setError] = useState('');
  const clientId = useRef(newClientId());
  const run = useMutation({
    mutationFn: (fn: () => Promise<void>) => fn(),
    meta: { haptic: true },
    onSuccess: async () => {
      setForm(null); setError(''); clientId.current = newClientId();
      // Starting here can stop a timer on another task, so every task's time is re-read.
      await Promise.all([qc.invalidateQueries({ queryKey: TIMER_KEY }), qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === 'task' && x.queryKey[2] === 'time' }), qc.invalidateQueries({ queryKey: TASKS_ROOT })]);
    },
    onError: (e) => { setError(errorMessage(e)); void timer.refetch(); void q.refetch(); },
  });
  const first = q.data?.pages[0];
  const running = timer.data?.timer;
  const here = running?.task.id === t.id;
  const can = !!t.can.time;
  if (!first || (!can && !first.entries.length)) return null;
  const entries = q.data!.pages.flatMap((p) => p.entries);
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionTitle title="Time" right={<T kind="caption">{`${formatDuration(first.total.seconds)}${t.estimateMinutes ? ` of ${minutesText(t.estimateMinutes)} planned` : ' in all'}`}</T>} />
      <Card style={{ gap: spacing.md }}>
        {can ? here && running ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Ionicons name="time" size={20} color={colors.green} /><Clock seconds={running.seconds} at={timer.dataUpdatedAt} />
            <Button label="Stop" icon="stop" variant="primary" loading={run.isPending} onPress={() => run.mutate(() => taskToolsApi.stopTimer())} style={{ flex: 1 }} />
          </View>
        ) : (
          <>
            {running ? (
              <Pressable onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: running.task.id } })} accessibilityRole="button">
                <T kind="small">{`Your timer is on ${running.task.code} ${running.task.title}. Starting it here stops that one.`}</T>
              </Pressable>
            ) : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Start timer" icon="play" variant="primary" disabled={run.isPending} onPress={() => run.mutate(() => taskToolsApi.startTimer(t.id))} style={{ flex: 1 }} />
              <Button label="Add time" icon="add" disabled={run.isPending} onPress={() => setForm(form === 'new' ? null : 'new')} style={{ flex: 1 }} />
            </View>
          </>
        ) : null}
        {timer.data?.autoStopped ? <T kind="small">Your last timer ran past the limit and stopped by itself. Check the time on it.</T> : null}
        {form === 'new' ? <EntryForm busy={run.isPending} onCancel={() => setForm(null)} onSave={(i) => run.mutate(() => taskToolsApi.addTime(t.id, i, clientId.current))} /> : null}
        {first.total.people.length > 1 ? <T kind="small">{first.total.people.map((p) => `${p.name} ${formatDuration(p.seconds)}`).join(', ')}</T> : null}
        {entries.map((e) => (
          <View key={e.id} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <T>{`${e.running ? 'Running now' : formatDuration(e.seconds)} · ${e.by.name}`}</T>
                <T kind="caption">{[formatDay(e.day), e.source === 'manual' ? 'added by hand' : '', e.edited ? 'edited' : '', e.autoStopped ? 'stopped at the limit' : ''].filter(Boolean).join(' · ')}</T>
                {e.note ? <T kind="small">{e.note}</T> : null}
              </View>
              {(e.can.edit || e.can.delete) && !e.running ? (
                <Pressable onPress={() => setForm(form === e.id ? null : e.id)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Change this time"><Ionicons name="ellipsis-horizontal" size={18} color={colors.muted} /></Pressable>
              ) : null}
            </View>
            {form === e.id ? (
              <View style={{ gap: spacing.sm }}>
                {e.can.edit ? <EntryForm entry={e} busy={run.isPending} onCancel={() => setForm(null)} onSave={(i) => run.mutate(() => taskToolsApi.editTime(t.id, e.id, i))} /> : null}
                {e.can.delete ? <Button label="Delete this time" variant="danger" disabled={run.isPending} onPress={() => run.mutate(() => taskToolsApi.deleteTime(t.id, e.id))} /> : null}
              </View>
            ) : null}
          </View>
        ))}
        {q.hasNextPage ? <Button label="Older entries" variant="ghost" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
        {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      </Card>
    </View>
  );
}
