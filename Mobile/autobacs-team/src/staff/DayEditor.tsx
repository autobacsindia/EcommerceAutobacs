/**
 * HR or an Admin puts one day's clock-ins right: change a time, take one off, add one. One save for
 * the whole day. The server keeps the first entries, works the marks out again and tells the employee.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { controlApi, errorMessage, type DayPunch } from '../api';
import { OptionField } from '../calendar/OptionField';
import { Note } from '../calendar/ui';
import { newClientId } from '../lib/device';
import { spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { useStaffChanged } from './changed';
import { dayChanges, dayLines, dayProblem, heldCount, type DayLine } from './dayEdit';
import { PUNCH_OPTIONS, requestIds } from './forms';
import { useSend } from './useSend';

const label = (type: DayLine['type']) => PUNCH_OPTIONS.find((o) => o.value === type)?.label ?? type;

export function DayEditor({ employeeId, date, punches, onClose }: { employeeId: string; date: string; punches: DayPunch[]; onClose: (saved: boolean) => void }) {
  const [lines, setLines] = useState(() => dayLines(punches));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const [added, setAdded] = useState(0);
  // The same changes sent again (a lost answer) are one save.
  const ids = useState(() => requestIds(newClientId))[0];
  const changed = useStaffChanged(employeeId);
  const save = useSend(() => {
    const changes = dayChanges(date, lines);
    return controlApi.editDay(employeeId, date, { changes, reason: reason.trim(), clientEditId: ids({ date, changes }) });
  }, { success: () => { changed(); onClose(true); } });
  const edit = (next: DayLine[]) => { setProblem(''); save.reset(); setLines(next); };
  const patch = (key: string, p: Partial<DayLine>) => edit(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const add = () => {
    setAdded(added + 1);
    edit([...lines, { key: `new-${added}`, type: lines.some((l) => l.type === 'in' && !l.removed) ? 'out' : 'in', time: '' }]);
  };
  const submit = () => { const p = dayProblem(date, lines, reason); setProblem(p); if (!p) save.send(); };
  const held = heldCount(punches);
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Change the times</T>
      {!lines.length ? <T kind="small">No clock-in on this day.</T> : null}
      {lines.map((l) => (
        <View key={l.key} style={{ gap: spacing.sm }}>
          {l.removed ? <T style={{ textDecorationLine: 'line-through' }}>{`${label(l.type)} ${l.time}`}</T> : (
            <>
              {l.punch ? null : <OptionField label="Entry" value={l.type} options={PUNCH_OPTIONS} onChange={(type) => patch(l.key, { type })} />}
              <DateField label={l.punch ? label(l.type) : 'Time (India)'} mode="time" value={l.time} onChange={(time) => patch(l.key, { time })} />
            </>
          )}
          <Button label={l.removed ? 'Keep it' : `Take off this ${label(l.type).toLowerCase()}`} variant="ghost" disabled={save.busy}
            onPress={() => (l.punch ? patch(l.key, { removed: !l.removed }) : edit(lines.filter((x) => x.key !== l.key)))} />
        </View>
      ))}
      <Button label="Add an entry" icon="add" disabled={save.busy} onPress={add} />
      {held ? <Note>{`${held} entry on this day is waiting for a check. Accept or refuse it on the Approve tab.`}</Note> : null}
      <Field label="Why" value={reason} onChangeText={setReason} maxLength={400} placeholder="For example: phone was off, came at 9" />
      <T kind="caption">The first entries are kept in the history. Late marks and the day count are worked out again. If payroll for this month is already closed, the difference goes into the next one.</T>
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Save day" variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => onClose(false)} />
    </Card>
  );
}
