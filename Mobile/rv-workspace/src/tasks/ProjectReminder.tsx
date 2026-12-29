/**
 * Once a day on Home: my project work that is late or due, project deadlines,
 * and (for owners and heads) whose work is late. The server decides what is in
 * it and stops sending it for the day once "Got it" is pressed.
 */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, taskToolsApi } from '../api';
import type { LatePerson } from '../api/taskTools';
import { formatDay, formatWhen } from '../lib/dates';
import { ownedLine, reminderHeading } from '../lib/projectForm';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { Pressable } from '../ui/selectable';
import { REMINDER_KEY } from './keys';

const days = (n: number) => `${n} day${n === 1 ? '' : 's'} late`;

function Line({ title, note, bad, onPress }: { title: string; note?: string; bad?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
      <T numberOfLines={2}>{title}</T>
      {note ? <T kind="caption" style={bad ? { color: colors.bad } : undefined}>{note}</T> : null}
    </Pressable>
  );
}

const people = (title: string, list: LatePerson[] | undefined) => (list?.length ? (
  <View><T kind="label">{title}</T>{list.map((p) => <T key={p.id} kind="small">{`${p.name || 'Someone'}: ${p.late} late item${p.late === 1 ? '' : 's'}, up to ${days(p.daysLate).replace(' late', '')}, ${p.lastUpdate ? `last update ${formatWhen(p.lastUpdate)}` : 'no update yet'}`}</T>)}</View>
) : null);

export function ProjectReminder() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: REMINDER_KEY, queryFn: () => taskToolsApi.reminder(), staleTime: 5 * 60_000, retry: 0 });
  const r = q.data;
  const gotIt = useMutation({
    mutationFn: (day: string) => taskToolsApi.dismissReminder(day),
    meta: { haptic: true },
    onSuccess: () => { qc.setQueryData(REMINDER_KEY, null); },
  });
  if (!r) return null;
  const c = r.mine?.counts;
  const task = (id: string) => () => router.push({ pathname: '/tasks/[id]', params: { id } });
  const job = (id: string) => () => router.push({ pathname: '/jobs/[id]', params: { id } });
  const mine = [
    { title: 'Overdue', items: r.mine?.overdue ?? [], total: c?.overdue ?? 0 },
    { title: 'Due today', items: r.mine?.today ?? [], total: c?.today ?? 0 },
    { title: 'Due in the next 2 days', items: r.mine?.soon ?? [], total: c?.soon ?? 0 },
    ...(r.weekly ? [{ title: 'No due date: add one', items: r.mine?.noDate ?? [], total: c?.noDate ?? 0 }] : []),
  ].filter((s) => s.items.length);
  return (
    <Card style={{ gap: spacing.md, borderColor: c?.overdue ? colors.bad : colors.line }}>
      <View style={{ gap: 2 }}>
        <T kind="h2" style={c?.overdue ? { color: colors.bad } : undefined}>{reminderHeading(c)}</T>
        <T kind="small">Open each one and move it on, change its date, or mark it done.</T>
      </View>
      {mine.map((s) => (
        <View key={s.title}>
          <T kind="label">{s.title}</T>
          {s.items.map((t) => <Line key={t.id} title={t.title} bad={t.daysLate > 0} note={[t.project?.name, t.daysLate ? days(t.daysLate) : t.dueOn ? formatDay(t.dueOn) : ''].filter(Boolean).join(', ')} onPress={task(t.id)} />)}
          {s.total > s.items.length ? <T kind="caption">{`and ${s.total - s.items.length} more`}</T> : null}
        </View>
      ))}
      {r.deadlines?.length ? (
        <View><T kind="label">Project deadlines</T>{r.deadlines.map((d) => <Line key={d.id} title={d.name} bad={d.daysLate > 0} note={`${d.daysLate ? `deadline ${days(d.daysLate)}` : d.dueOn === r.day ? 'deadline today' : `deadline ${formatDay(d.dueOn)}`}, ${d.open} open`} onPress={job(d.id)} />)}</View>
      ) : null}
      {r.projects?.length ? (
        <View style={{ gap: 4 }}>
          <T kind="label">Projects you own</T>
          {r.projects.map((p) => (
            <View key={p.id}>
              <Line title={p.name} bad={p.late > 0 || p.projectLate} note={ownedLine(p)} onPress={job(p.id)} />
              {p.lateTasks?.map((t) => <T key={t.id} kind="small" style={{ color: colors.bad }}>{`Late: ${t.title}`}</T>)}
              {p.dueTodayTasks?.map((t) => <T key={t.id} kind="small">{`Due today: ${t.title}`}</T>)}
              {people('Not updated', p.notUpdated)}
            </View>
          ))}
        </View>
      ) : null}
      {people('Late work across projects', r.team)}
      {gotIt.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(gotIt.error)}</T> : null}
      <Button label="Got it" variant="primary" loading={gotIt.isPending} onPress={() => gotIt.mutate(r.day)} />
    </Card>
  );
}
