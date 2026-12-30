/** Everyone's attendance today, one line each (GET /hr/attendance/today): in, out, worked and status. Tap for the day. */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { errorMessage, staffAdminApi } from '../../src/api';
import { Pick, Picks } from '../../src/calendar/ui';
import { formatDay } from '../../src/lib/dates';
import { teamLabel } from '../../src/lib/staff';
import { usePages } from '../../src/lib/usePages';
import { HrGate, TeamPicks } from '../../src/staff/Gate';
import { BOARD_FILTERS, boardMatches, boardStatus, boardTimes, type BoardFilter } from '../../src/staff/reports';
import { Card, Chip, EmptyState, ErrorState, LinkRow, Screen, SkeletonList, T } from '../../src/ui';
import { ShowMore } from '../../src/ui/ShowMore';

export default function BoardScreen() {
  return <HrGate heads><Board /></HrGate>;
}

function Board() {
  const [team, setTeam] = useState('');
  const [filter, setFilter] = useState<BoardFilter>('all');
  const q = usePages(['team-today', 'board', team], (c) => staffAdminApi.todayBoard(team, c), { refetchInterval: 60_000 });
  const date = q.data?.pages[0]?.date;
  const rows = q.rows.filter((r) => boardMatches(r, filter));
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <TeamPicks value={team} onChange={setTeam} />
      <Picks>{BOARD_FILTERS.map((f) => <Pick key={f.value} label={f.label} on={filter === f.value} onPress={() => setFilter(f.value)} />)}</Picks>
      {q.isPending ? <SkeletonList rows={6} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <>
          {date ? <T kind="small">{formatDay(date)}</T> : null}
          {rows.length ? (
            <Card style={{ paddingVertical: 4 }}>
              {rows.map((r, i) => {
                const st = boardStatus(r);
                return (
                  <LinkRow key={r.id} last={i === rows.length - 1} label={`${r.employee.name}. ${st.label}. Open today's details`}
                    onPress={() => router.push({ pathname: '/staff-day/[id]/[date]', params: { id: r.id, date: date!, name: r.employee.name } })}>
                    <View style={{ flex: 1 }}>
                      <T kind="bodyBold">{r.employee.name}</T>
                      <T kind="small">{[r.employee.designation || teamLabel(r.employee.team), r.employee.employeeCode].filter(Boolean).join(' · ')}</T>
                      {boardTimes(r) ? <T kind="caption">{boardTimes(r)}</T> : null}
                    </View>
                    <Chip label={st.label} tone={st.tone} />
                  </LinkRow>
                );
              })}
            </Card>
          ) : <Card><EmptyState icon="people-outline" title={q.rows.length ? 'Nobody matches this filter' : 'Nobody here'} message={q.hasNextPage ? 'More people are not loaded yet. Tap Show more.' : undefined} /></Card>}
          <ShowMore q={q} />
        </>
      )}
    </Screen>
  );
}
