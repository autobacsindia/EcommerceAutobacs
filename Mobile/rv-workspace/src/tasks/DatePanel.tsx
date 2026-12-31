/**
 * New dates on a task (RV web lateDates.tsx + dueRules.tsx DueApprovalPanel).
 * The person doing it asks for a date with a reason; whoever gave it (or a head, or
 * the admin) approves it, gives another, or says no. Which of these shows is the
 * server's `can`. Nothing moves until it answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { tasksApi, type Task } from '../api';
import { useHoursOn } from '../hooks/useOfficeHours';
import { istDate } from '../lib/dates';
import { ASK_TEXT, LATE_REASONS, NOTE_MIN, askKind, dueKeyText, dueText, isAhead } from '../lib/taskDates';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { ReasonBox } from '../ui/kit';
import { ChipRow, FilterChip } from '../ui/premium';

type Props = { t: Task; onSaved: (next: Task, said: string) => void; onFail: (e: unknown) => void };

function WhenFields({ on, time, setOn, setTime }: { on: string; time: string | null; setOn: (v: string) => void; setTime: (v: string | null) => void }) {
  const closing = useHoursOn(on || istDate())?.end ?? '17:00';
  return (
    <>
      <DateField label="New date" value={on} min={istDate()} onChange={setOn} />
      {time ? <DateField label="Time" mode="time" value={time} onChange={setTime} /> : null}
      <Button label={time ? 'No fixed time' : 'Add a time'} variant="ghost" onPress={() => setTime(time ? null : closing)} />
      {on && !isAhead(on, time) ? <T kind="small" style={{ color: colors.bad }}>Pick a date and time that is still ahead.</T> : null}
    </>
  );
}

function AskForm({ t, onSaved, onFail, onClose }: Props & { onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [on, setOn] = useState('');
  const [time, setTime] = useState<string | null>(t.dueTime);
  const ask = useMutation({
    meta: { haptic: true },
    mutationFn: () => tasksApi.askNewDate(t, { reason, note: note.trim(), dueOn: on, dueTime: time }),
    onSuccess: (next) => { onClose(); onSaved(next, `Sent to ${t.createdBy.name || 'your manager'} for approval`); },
    onError: onFail,
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">{ASK_TEXT[askKind(t)].why}</T>
      <ChipRow>{LATE_REASONS.map((r) => <FilterChip key={r.value} label={r.label} on={r.value === reason} onPress={() => setReason(r.value)} />)}</ChipRow>
      <Field label="What happened?" value={note} maxLength={500} placeholder="e.g. RK hasn’t sent the car model yet" onChangeText={setNote} />
      <WhenFields on={on} time={time} setOn={setOn} setTime={setTime} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" style={{ flex: 1 }} disabled={ask.isPending} onPress={onClose} />
        <Button label="Send for approval" variant="primary" style={{ flex: 1 }} disabled={!reason || note.trim().length < NOTE_MIN || !isAhead(on, time)} loading={ask.isPending} onPress={() => ask.mutate()} />
      </View>
    </Card>
  );
}

/** Approve / another date / not approve. */
function Decide({ t, onSaved, onFail }: Props) {
  const lr = t.lateRequest!;
  const [mode, setMode] = useState<null | 'other' | 'no'>(null);
  const [on, setOn] = useState(lr.dueOn);
  const [time, setTime] = useState(lr.dueTime);
  const decide = useMutation({
    meta: { haptic: true },
    mutationFn: (d: Parameters<typeof tasksApi.decideNewDate>[1]) => tasksApi.decideNewDate(t, d),
    onSuccess: (next, d) => { setMode(null); onSaved(next, d.decision === 'approve' ? 'New date approved. They have been told' : 'Not approved. They have been told'); },
    onError: onFail,
  });
  if (mode === 'no') return <ReasonBox label="Why not? What should they do?" placeholder="e.g. Needed today, call RK now" confirmLabel="Send" busy={decide.isPending} onCancel={() => setMode(null)} onConfirm={(note) => decide.mutate({ decision: 'reject', note })} />;
  if (mode === 'other') {
    return (
      <>
        <WhenFields on={on} time={time} setOn={setOn} setTime={setTime} />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Back" style={{ flex: 1 }} disabled={decide.isPending} onPress={() => setMode(null)} />
          <Button label="Approve this date" variant="primary" style={{ flex: 1 }} disabled={!isAhead(on, time)} loading={decide.isPending} onPress={() => decide.mutate({ decision: 'approve', dueOn: on, dueTime: time })} />
        </View>
      </>
    );
  }
  return (
    <>
      <Button label={`Approve ${dueText(lr.dueOn, lr.dueTime)}`} variant="primary" loading={decide.isPending} onPress={() => decide.mutate({ decision: 'approve' })} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Another date" style={{ flex: 1 }} disabled={decide.isPending} onPress={() => setMode('other')} />
        <Button label="Not approve" style={{ flex: 1 }} disabled={decide.isPending} onPress={() => setMode('no')} />
      </View>
    </>
  );
}

/** A due date far enough away to need a manager's yes. */
function DueApproval({ t, onSaved, onFail }: Props) {
  const a = t.dueApproval!;
  const [refusing, setRefusing] = useState(false);
  const decide = useMutation({
    meta: { haptic: true },
    mutationFn: (d: { decision: 'approve' | 'reject'; note?: string }) => tasksApi.decideDue(t, d),
    onSuccess: (next, d) => { setRefusing(false); onSaved(next, d.decision === 'approve' ? 'Due date approved' : 'Not approved. They have been told'); },
    onError: onFail,
  });
  if (a.status === 'rejected') return <Card><T kind="small" style={{ color: colors.bad }}>{a.decidedBy?.name || 'The manager'} did not approve {dueText(a.dueOn)}.{a.note ? ` “${a.note}”` : ''}</T></Card>;
  if (a.status !== 'pending') return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="small"><T kind="bodyBold">Date waiting for approval: </T>{a.requestedBy.name || 'Someone'} asked for {dueText(a.dueOn)}.</T>
      {!t.can.approveDue ? <T kind="caption">Waiting for {a.waitingOn || 'a manager'} to approve.</T> : refusing ? (
        <ReasonBox label="Why not? Which date would do?" confirmLabel="Send" busy={decide.isPending} onCancel={() => setRefusing(false)} onConfirm={(note) => decide.mutate({ decision: 'reject', note })} />
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Not approve" style={{ flex: 1 }} disabled={decide.isPending} onPress={() => setRefusing(true)} />
          <Button label="Approve date" variant="primary" style={{ flex: 1 }} loading={decide.isPending} onPress={() => decide.mutate({ decision: 'approve' })} />
        </View>
      )}
    </Card>
  );
}

export function DatePanel(p: Props) {
  const { t } = p;
  const [asking, setAsking] = useState(false);
  const lr = t.lateRequest;
  const misses = t.misses ?? 0;
  if (t.bucket !== 'open') return null;
  return (
    <>
      {t.dueApproval ? <DueApproval {...p} /> : null}
      {lr?.status === 'pending' ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{lr.late ? 'Late: new date asked for' : lr.atStart ? 'Can’t make this date' : 'More time asked for'}</T>
          <T kind="small">{lr.requestedBy.name || 'Someone'} asks for {dueText(lr.dueOn, lr.dueTime)}. {lr.reasonLabel}: “{lr.note}”</T>
          {t.can.decideNewDate ? <Decide key={`${lr.dueOn} ${lr.dueTime}`} {...p} /> : <T kind="caption">Waiting for {lr.waitingOn || 'a manager'} to approve.</T>}
        </Card>
      ) : null}
      {lr?.status === 'rejected' ? <T kind="small" style={{ color: colors.bad }}>{lr.decidedBy?.name || 'Your manager'} did not approve {dueText(lr.dueOn, lr.dueTime)}{lr.decisionNote ? `: “${lr.decisionNote}”` : '.'}</T> : null}
      {lr?.status === 'approved' && lr.approvedDue ? <T kind="small" style={{ color: colors.green }}>New date {dueKeyText(lr.approvedDue)} approved by {lr.decidedBy?.name || 'a manager'}.</T> : null}
      {t.overdue && misses > 1 ? <T kind="small" style={{ color: colors.bad }}>Missed {misses} times.</T> : null}
      {!t.can.askNewDate ? null : asking ? <AskForm {...p} onClose={() => setAsking(false)} /> : (
        <Button label={ASK_TEXT[askKind(t)].open} icon="calendar-outline" onPress={() => setAsking(true)} />
      )}
    </>
  );
}
