/** My month (RV web MonthView): what was due or finished in a month, by the server's own counts. */
import { useState } from 'react';
import { View } from 'react-native';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, taskToolsApi } from '../api';
import type { MonthGroup } from '../api/taskTools';
import { formatMonth, istMonth, shiftMonth } from '../lib/dates';
import { loaded } from '../lib/queryState';
import { FIRST_TASK_MONTH, monthOutcome } from '../lib/tasks';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Segmented, T } from '../ui';
import { FilterRow, FilterSelect } from '../ui/FilterSelect';
import { ListSkeleton } from '../ui/kit';
import { ChipRow, FilterChip, Illustrated } from '../ui/premium';
import { Pressable } from '../ui/selectable';
import { TASKS_ROOT } from './keys';
import { TaskCard } from './TaskCard';

const NONE = { priority: '', timing: '', place: '', sort: '' };

export function MonthView() {
  const now = istMonth();
  const last = shiftMonth(now, 12);
  const [month, setMonth] = useState(now);
  const [who, setWho] = useState<'me' | 'byMe'>('me');
  const [group, setGroup] = useState<MonthGroup>('all');
  const [f, setF] = useState(NONE);
  const filter = { month, who, group, sort: f.sort || 'due', priority: f.priority, timing: f.timing, place: f.place };
  const q = useInfiniteQuery({
    queryKey: [...TASKS_ROOT, 'month', filter],
    queryFn: ({ pageParam }) => taskToolsApi.month(filter, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.nextCursor,
    placeholderData: keepPreviousData,
  });
  // Another month or side has other lists and projects: that filter starts over.
  const go = (by: number) => { setMonth(shiftMonth(month, by)); setF({ ...f, place: '' }); };
  const v = loaded(q);
  const first = q.data?.pages[0];
  const c = first?.counts;
  const places = first?.places;
  const arrow = (by: number, off: boolean, label: string) => (
    <Pressable onPress={() => go(by)} disabled={off} hitSlop={12} accessibilityRole="button" accessibilityLabel={label} style={{ opacity: off ? 0.3 : 1 }}>
      <Ionicons name={by < 0 ? 'chevron-back' : 'chevron-forward'} size={22} color={colors.ink} />
    </Pressable>
  );
  const rows = v.kind === 'ready' ? v.data.pages.flatMap((p) => p.tasks) : [];
  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {arrow(-1, month <= FIRST_TASK_MONTH, 'Previous month')}
          <T kind="h2">{formatMonth(month)}</T>
          {arrow(1, month >= last, 'Next month')}
        </View>
        <Segmented value={who} onChange={(w) => { setWho(w); setF({ ...f, place: '' }); }} options={[{ value: 'me', label: 'Given to me' }, { value: 'byMe', label: 'I gave' }]} />
      </Card>
      <ChipRow>
        {([['all', 'All', c?.all], ['completed', 'Completed', c?.completed], ['overdue', 'Overdue', c?.overdue], ['pending', 'Pending', c?.pending]] as const).map(([value, label, count]) => (
          <FilterChip key={value} label={label} count={count} on={group === value && !f.timing} onPress={() => { setGroup(value); setF({ ...f, timing: '' }); }} />
        ))}
        <FilterChip label="Finished late" count={c?.finishedLate} on={group === 'completed' && f.timing === 'late'} onPress={() => { setGroup('completed'); setF({ ...f, timing: 'late' }); }} />
      </ChipRow>
      <FilterRow active={Object.values(f).some(Boolean)} onClear={() => setF(NONE)}>
        <FilterSelect label="Priority" allLabel="Any priority" value={f.priority} onChange={(priority) => setF({ ...f, priority })} options={[{ value: 'urgent', label: 'Urgent' }, { value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' }]} />
        <FilterSelect label="List or project" allLabel="Any list or project" value={f.place} onChange={(place) => setF({ ...f, place })} options={[
          ...(places?.lists ?? []).map((l) => ({ value: `list:${l.id}`, label: `List: ${l.folder ? `${l.folder.name}, ` : ''}${l.name}` })),
          ...(places?.projects ?? []).map((p) => ({ value: `project:${p.id}`, label: `Project: ${p.name}` })),
          ...(places?.hasNone ? [{ value: 'none', label: 'Not in a list or project' }] : []),
        ]} />
        <FilterSelect label="Late or on time" allLabel="Late or on time" value={f.timing} onChange={(timing) => setF({ ...f, timing })} options={[{ value: 'late', label: 'Late' }, { value: 'onTime', label: 'On time' }]} />
        <FilterSelect label="Sort" allLabel="By due date" value={f.sort} onChange={(sort) => setF({ ...f, sort })} options={[{ value: 'completed', label: 'By completed date' }, { value: 'priority', label: 'By priority' }, { value: 'title', label: 'By title' }, { value: 'number', label: 'By number' }]} />
      </FilterRow>
      {v.kind === 'loading' ? <ListSkeleton /> : v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : rows.length ? (
        <View style={{ gap: spacing.sm, opacity: q.isPlaceholderData ? 0.6 : 1 }}>
          {rows.map((t) => {
            const o = monthOutcome(t);
            return <View key={t.id} style={{ gap: 4 }}><TaskCard t={t} /><View style={{ flexDirection: 'row' }}><Chip label={o.text} tone={o.tone} /></View></View>;
          })}
          {q.hasNextPage ? <Button label="Show more" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
        </View>
      ) : <Card style={{ padding: 0 }}><Illustrated icon="calendar-outline" title="No tasks here" hint="Tasks that are due or finished in this month show up here." /></Card>}
    </>
  );
}
