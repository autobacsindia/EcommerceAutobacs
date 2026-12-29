/** What people answered when the attendance alarm rang, one day at a time (GET /hr/attendance-reasons). */
import { useState } from 'react';
import { View } from 'react-native';
import { errorMessage, staffAdminApi } from '../../src/api';
import { formatTime, istDate } from '../../src/lib/dates';
import { alarmAnswer, alarmTitle } from '../../src/lib/dayDetail';
import { teamLabel } from '../../src/lib/staff';
import { usePages } from '../../src/lib/usePages';
import { HrGate, TeamPicks } from '../../src/staff/Gate';
import { alarmDetail, alarmTone } from '../../src/staff/reports';
import { Card, Chip, EmptyState, ErrorState, Li, Screen, SkeletonList, T } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { ShowMore } from '../../src/ui/ShowMore';

export default function AlarmAnswersScreen() {
  return <HrGate heads><AlarmAnswers /></HrGate>;
}

function AlarmAnswers() {
  const [date, setDate] = useState(istDate());
  const [team, setTeam] = useState('');
  const q = usePages(['alarm-answers', date, team], (c) => staffAdminApi.alarmAnswers(date, team, c));
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <T kind="small">What people answered when the app’s attendance alarm rang. Late does not change pay; it is for information.</T>
      <DateField label="Day" value={date} max={istDate()} onChange={setDate} />
      <TeamPicks value={team} onChange={setTeam} />
      {q.isPending ? <SkeletonList rows={5} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : q.rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {q.rows.map((r, i) => (
            <Li key={r.id} last={i === q.rows.length - 1}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{r.employee?.name || 'Former employee'}</T>
                <T kind="small">{[alarmTitle(r.kind), formatTime(r.eventAt), r.employee ? teamLabel(r.employee.team) : ''].filter(Boolean).join(' · ')}</T>
                {alarmDetail(r) ? <T kind="small">{alarmDetail(r)}</T> : null}
                {r.reason ? <T>{r.reason}</T> : null}
                {r.headNotified ? <T kind="caption">Team head told</T> : null}
              </View>
              <Chip label={alarmAnswer(r.choice)} tone={alarmTone(r.choice)} />
            </Li>
          ))}
        </Card>
      ) : <Card><EmptyState icon="alarm-outline" title="No alarm answers this day" message="When someone is late, stays back, or leaves the work site while clocked in, their answer shows here." /></Card>}
      <ShowMore q={q} />
    </Screen>
  );
}
