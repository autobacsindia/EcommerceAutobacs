/**
 * One change to every picked task: status, person, due date, priority, tag, or
 * Trash. The server checks each task on its own and says which it refused; the
 * refused ones stay picked.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { errorMessage, tasksApi, taskToolsApi, type TaskRow } from '../api';
import type { BulkChange, BulkResult } from '../api/taskTools';
import { formatDay, istDate } from '../lib/dates';
import { cleanTag, TAG_MAX } from '../lib/taskDetails';
import { bulkWords } from '../lib/tasks';
import { colors, spacing } from '../theme';
import { Button, Card, Field, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { DateField } from '../ui/DateField';
import { FilterSelect } from '../ui/FilterSelect';
import { showToast } from '../ui/toast';
import { PEOPLE_KEY } from './keys';
import { useRefreshTask } from './useRefreshTask';

export const BULK_MAX = 50;
type What = 'status' | 'person' | 'due' | 'priority' | 'tag' | 'trash';

export function BulkBar({ picked, onDone }: { picked: TaskRow[]; onDone: (failed: string[]) => void }) {
  const refresh = useRefreshTask();
  const [what, setWhat] = useState<What>('status');
  const [day, setDay] = useState('');
  const [tag, setTag] = useState('');
  const people = useQuery({ queryKey: PEOPLE_KEY, queryFn: () => tasksApi.people(), enabled: what === 'person', staleTime: 10 * 60_000 });
  const run = useMutation({
    mutationFn: (changes: BulkChange) => taskToolsApi.bulk(picked.map(({ id, rev }) => ({ id, rev })), changes),
    meta: { haptic: true },
    onSuccess: async (r: BulkResult) => {
      showToast({ text: bulkWords(r), tone: r.failed ? 'bad' : undefined });
      setTag('');
      await refresh();
      onDone(r.results.filter((x) => !x.ok).map((x) => x.id));
    },
  });
  const n = picked.length;
  const tooMany = n > BULK_MAX;
  const off = run.isPending || !n || tooMany;
  const choices = <V extends string>(options: { value: V; label: string }[], change: (v: V) => BulkChange) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {options.map((o) => <Button key={o.value} label={o.label} disabled={off} onPress={() => run.mutate(change(o.value))} />)}
    </View>
  );
  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T kind="bodyBold">{n ? `${n} picked` : 'Tap the tasks to change'}</T>
        <Button label="Close" variant="ghost" disabled={run.isPending} onPress={() => onDone([])} />
      </View>
      <Segmented value={what} onChange={setWhat} options={[{ value: 'status', label: 'Status' }, { value: 'person', label: 'Person' }, { value: 'due', label: 'Due' }]} />
      <Segmented value={what} onChange={setWhat} options={[{ value: 'priority', label: 'Priority' }, { value: 'tag', label: 'Tag' }, { value: 'trash', label: 'Trash' }]} />
      {what === 'status' ? choices([{ value: 'todo', label: 'To do' }, { value: 'in_progress', label: 'In progress' }, { value: 'done', label: 'Done' }], (status) => ({ status })) : null}
      {what === 'priority' ? choices([{ value: 'urgent', label: 'Urgent' }, { value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' }], (priority) => ({ priority })) : null}
      {what === 'person' ? people.data ? (
        <FilterSelect label="Give to" allLabel="Choose a person" value="" onChange={(assigneeId) => { if (assigneeId && !off) run.mutate({ assigneeId }); }} options={people.data.map((p) => ({ value: p.id, label: `${p.name}, ${p.teamLabel}` }))} />
      ) : <T kind="small">{people.error ? errorMessage(people.error) : 'Loading people…'}</T> : null}
      {what === 'due' ? (
        <>
          <DateField label="New due date" value={day} onChange={setDay} min={istDate()} />
          <Button label={day ? `Set due ${formatDay(day)}` : 'Pick a date'} variant="primary" disabled={off || !day} loading={run.isPending} onPress={() => run.mutate({ dueOn: day })} />
        </>
      ) : null}
      {what === 'tag' ? (
        <>
          <Field label="Tag" value={tag} onChangeText={setTag} maxLength={TAG_MAX} autoCapitalize="none" />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Add tag" variant="primary" style={{ flex: 1 }} disabled={off || !cleanTag(tag)} onPress={() => run.mutate({ addTags: [cleanTag(tag)] })} />
            <Button label="Remove tag" style={{ flex: 1 }} disabled={off || !cleanTag(tag)} onPress={() => run.mutate({ removeTags: [cleanTag(tag)] })} />
          </View>
        </>
      ) : null}
      {what === 'trash' ? (
        <ConfirmButton label="Move to Trash" variant="danger" disabled={off} loading={run.isPending} confirmLabel="Yes, move them"
          question={`Delete ${n} task${n === 1 ? '' : 's'}? They move to Trash and can be restored from there.`} onConfirm={() => run.mutate({ archived: true })} />
      ) : null}
      {tooMany ? <T kind="small" style={{ color: colors.bad }}>{`Pick at most ${BULK_MAX} at a time.`}</T> : null}
      {run.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
    </Card>
  );
}
