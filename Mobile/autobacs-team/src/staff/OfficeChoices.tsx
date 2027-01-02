/** For Admins and HR: whether an Admin has to clock in, and which optional alerts reach the phone. An Admin sets anyone's; HR their own. */
import { Switch, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { controlApi, errorMessage, staffAdminApi, type AlertChoices, type Employee } from '../api';
import { Note } from '../calendar/ui';
import { colors, spacing } from '../theme';
import { Card, ErrorState, Li, SkeletonList, T } from '../ui';
import { useStaffChanged } from './changed';
import { useSend } from './useSend';

const ALERTS: { key: keyof AlertChoices; label: string; hint: string }[] = [
  { key: 'clock', label: 'My clock-in and clock-out reminders', hint: 'The alarm and reminder everyone else gets.' },
  { key: 'team', label: 'Staff who did not answer an alarm', hint: 'For example: someone has not clocked in and gave no reason.' },
  { key: 'tasks', label: 'Tasks given to me, and mentions', hint: '' },
  { key: 'news', label: 'Announcements', hint: '' },
];

function Choice({ label, hint, on, disabled, last, onChange }: { label: string; hint: string; on: boolean; disabled: boolean; last?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Li last={last}>
      <View style={{ flex: 1 }}><T>{label}</T>{hint ? <T kind="caption">{hint}</T> : null}</View>
      <Switch value={on} disabled={disabled} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.green, false: colors.line }} />
    </Li>
  );
}

export function OfficeChoices({ employee: e, byAdmin, self }: { employee: Employee; byAdmin: boolean; self: boolean }) {
  const login = useQuery({ queryKey: ['staff', e.id, 'login', e.user ?? ''], queryFn: () => staffAdminApi.login(e.id), enabled: !!e.user, retry: false }).data;
  const isAdminLogin = login?.role === 'admin';
  const showAlerts = byAdmin || self;
  if (!login || e.status === 'exited' || !(isAdminLogin || (login.team === 'hr' && login.active)) || (!isAdminLogin && !showAlerts)) return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Clock-in and alerts</T>
      {isAdminLogin ? <ClockNeeded employee={e} readOnly={!byAdmin} /> : <T kind="small">HR clocks in as usual, from anywhere. Reminders and alarms stay off unless switched on here.</T>}
      {showAlerts ? <Alerts employeeId={e.id} /> : null}
    </Card>
  );
}

function ClockNeeded({ employee: e, readOnly }: { employee: Employee; readOnly: boolean }) {
  const changed = useStaffChanged(e.id);
  const qc = useQueryClient();
  const needed = e.clockNeeded !== false;
  const save = useSend((clockNeeded: boolean) => staffAdminApi.updateEmployee(e.id, e.rev ?? 0, { clockNeeded }), {
    success: (saved) => { changed(saved); void qc.invalidateQueries({ queryKey: ['status'] }); },
    error: () => changed(),
  });
  return (
    <>
      <Choice label="Has to clock in" on={needed} disabled={readOnly || save.busy} onChange={save.send} last
        hint={needed ? 'Switched off: from today every working day counts as a full day, with no late marks. Earlier days stay as they are.' : 'Working days count as full days. Switched on again, it starts tomorrow.'} />
      {save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
    </>
  );
}

function Alerts({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const key = ['staff', employeeId, 'alerts'];
  const q = useQuery({ queryKey: key, queryFn: () => controlApi.alerts(employeeId), retry: false });
  const save = useSend((input: Partial<AlertChoices>) => controlApi.setAlerts(employeeId, input), {
    success: (saved) => { qc.setQueryData(key, saved); void qc.invalidateQueries({ queryKey: ['status'] }); },
  });
  if (q.isPending) return <SkeletonList rows={2} />;
  if (!q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return (
    <>
      <T kind="bodyBold">Phone alerts</T>
      {ALERTS.map((a, i) => <Choice key={a.key} label={a.label} hint={a.hint} on={q.data[a.key]} disabled={save.busy} last={i === ALERTS.length - 1} onChange={(on) => save.send({ [a.key]: on })} />)}
      <T kind="caption">Requests waiting for an answer, answers to your own requests and payslips always come.</T>
      {save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
    </>
  );
}
