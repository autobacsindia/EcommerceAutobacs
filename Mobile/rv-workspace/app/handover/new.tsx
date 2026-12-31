/**
 * Record a resignation (RV web HandoverHome; HR and admins: the server's canRecord).
 *   GET  /staff/departures/people
 *   POST /staff/departures { userId, resignedOn, lastDay, reason, successorId }
 * A second press or a retry returns the same record; an open record with other dates is refused.
 */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deskApi, errorMessage, type DepartureInput } from '../../src/api';
import { DepartureFields, usePeople } from '../../src/handover/DepartureFields';
import { dayLabel, departureProblem } from '../../src/lib/handover';
import { colors } from '../../src/theme';
import { ErrorState, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { FilterSelect } from '../../src/ui/FilterSelect';
import { DetailSkeleton } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { HANDOVER_KEY, HOME_KEY, handoverKey } from '../../src/work/keys';

export default function RecordResignation() {
  const qc = useQueryClient();
  const people = usePeople();
  const [userId, setUserId] = useState('');
  const [f, setF] = useState<DepartureInput>({ resignedOn: '', lastDay: '', reason: '', successorId: '' });
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.recordDeparture(userId, f),
    onSuccess: (d) => {
      qc.setQueryData(handoverKey(d.id), d);
      void qc.invalidateQueries({ queryKey: HANDOVER_KEY });
      void qc.invalidateQueries({ queryKey: HOME_KEY });
      showToast({ text: 'Recorded', tone: 'ok', icon: 'checkmark-circle-outline' });
      router.replace({ pathname: '/handover/[id]', params: { id: d.id } });
    },
  });
  const who = people.data?.find((p) => p.id === userId);
  const problem = !userId ? 'Choose who is leaving.' : departureProblem(f);
  const title = <Stack.Screen options={{ title: 'Record a resignation' }} />;
  if (people.isPending) return <>{title}<DetailSkeleton /></>;
  if (!people.data) return <Screen>{title}<ErrorState message={errorMessage(people.error)} onRetry={() => void people.refetch()} /></Screen>;
  return (
    <Screen>
      {title}
      <T kind="small">Their team will see the handover. Their staff login switches off by itself the day after the last day.</T>
      <T kind="label">Who is leaving</T>
      <FilterSelect label="Who is leaving" allLabel="Choose a person" value={userId} options={people.data.map((p) => ({ value: p.id, label: `${p.name} (${p.teamLabel})` }))}
        onChange={(id) => { save.reset(); setUserId(id); if (id === f.successorId) setF({ ...f, successorId: '' }); }} />
      <DepartureFields value={f} onChange={(p) => { save.reset(); setF({ ...f, ...p }); }} leaverId={userId} />
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : problem ? <T kind="caption">{problem}</T> : null}
      <ConfirmButton label="Save" confirmLabel="Yes, record it" disabled={!!problem || save.isPending} loading={save.isPending}
        question={`Record that ${who?.name ?? 'they'} resigned on ${dayLabel(f.resignedOn)} and their last day is ${dayLabel(f.lastDay)}?`}
        onConfirm={() => save.mutate()} />
    </Screen>
  );
}
