/** One person's comp-off on their page: what is left, each worked day, and HR's add or take back. */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, leaveSetupApi } from '../api';
import type { CompOffChange } from '../api/leaveSetup';
import { Note, Pick, Picks } from '../calendar/ui';
import { creditLine } from '../lib/compOff';
import { formatDay, istDate } from '../lib/dates';
import { newClientId } from '../lib/device';
import { halfDaysToDays } from '../lib/format';
import { spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Field, Li, Row, SkeletonList, T } from '../ui';
import { DateField } from '../ui/DateField';
import { useStaffChanged } from './changed';
import { requestIds } from './forms';
import { compOffBody, compOffProblem, type CompOffForm } from './leaveSetup';
import { useSend } from './useSend';

export function CompOffCard({ id, readOnly }: { id: string; readOnly: boolean }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState('');
  const q = useQuery({ queryKey: ['staff', id, 'comp-off'], queryFn: () => leaveSetupApi.compOff(id) });
  const s = q.data;
  return (
    <>
      <T kind="h2">Comp-off</T>
      {q.isPending ? <SkeletonList rows={2} /> : !s ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !s.enabled ? (
        <Card><T kind="small">Comp-off is not switched on yet. Add it on HR tools, Leave types.</T></Card>
      ) : (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{`${halfDaysToDays(s.available)} ${s.available === 2 ? 'day' : 'days'} available${s.pending > 0 ? ` (${halfDaysToDays(s.pending)} waiting for approval)` : ''}`}</T>
          <T kind="caption">{`Earned by working a weekly off or holiday. Each one can be used within ${s.expiryDays} days.`}</T>
          {s.credits.map((c, i) => {
            const line = creditLine(c, istDate());
            return (
              <Li key={line.key} last={i === s.credits.length - 1}>
                <View style={{ flex: 1 }}><T kind="bodyBold">{line.title}</T><T kind="small">{line.sub}</T></View>
                <Chip label={line.chip} tone={line.tone} />
              </Li>
            );
          })}
        </Card>
      )}
      {saved ? <Note tone="info">{saved}</Note> : null}
      {!s?.enabled || readOnly ? null : open ? <ChangeCompOff id={id} onClose={(text) => { setOpen(false); setSaved(text); }} /> : (
        <Button label="Add or take back comp-off" icon="create-outline" onPress={() => { setSaved(''); setOpen(true); }} />
      )}
    </>
  );
}

function ChangeCompOff({ id, onClose }: { id: string; onClose: (saved: string) => void }) {
  const [f, setF] = useState<CompOffForm>({ workDate: istDate(), add: true, half: false, reason: '' });
  const [problem, setProblem] = useState('');
  const [ids] = useState(() => requestIds(newClientId));
  const changed = useStaffChanged(id);
  const save = useSend((input: CompOffChange) => leaveSetupApi.changeCompOff(id, input), {
    success: ({ entry }) => {
      changed();
      const n = Math.abs(entry.deltaHalfDays);
      onClose(`${entry.deltaHalfDays > 0 ? 'Added' : 'Took back'} ${halfDaysToDays(n)} day for ${formatDay(entry.workDate)}.`);
    },
  });
  const submit = () => {
    const p = compOffProblem(f);
    setProblem(p);
    if (p) return;
    const body = compOffBody(f);
    save.send({ ...body, clientRequestId: ids(body) });
  };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Add or take back comp-off</T>
      <Picks>
        <Pick label="Add" on={f.add} onPress={() => setF({ ...f, add: true })} />
        <Pick label="Take back" on={!f.add} onPress={() => setF({ ...f, add: false })} />
        <Pick box label="Half day only" on={f.half} onPress={() => setF({ ...f, half: !f.half })} />
      </Picks>
      <DateField label="Day worked (weekly off or holiday)" value={f.workDate} max={istDate()} onChange={(workDate) => setF({ ...f, workDate })} />
      <Field label="Why" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} maxLength={500} placeholder="Worked at the customer site on Sunday" />
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Row>
        <Button label="Cancel" disabled={save.busy} onPress={() => onClose('')} style={{ flex: 1 }} />
        <Button label="Save" variant="primary" loading={save.busy} onPress={submit} style={{ flex: 1.4 }} />
      </Row>
    </Card>
  );
}
