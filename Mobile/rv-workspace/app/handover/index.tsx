/**
 * Handover (RV web /team/handover): when someone on the team leaves — their last
 * day, who takes over, their note and open work.
 *   GET /staff/departures/mine   yours (leaving, or taking over from someone)
 *   GET /staff/departures        people leaving your team (admins: every team), cursor pages
 * The server scopes both lists. Recording a resignation and changing its dates
 * or successor (HR / admin, `canRecord` / `can.manage`) stay on RV web.
 */
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { deskApi, errorMessage, type Departure } from '../../src/api';
import { dayLabel, timing } from '../../src/lib/handover';
import { HANDOVER_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { Empty, ListSkeleton, PagedList } from '../../src/ui/kit';
import { PressScale } from '../../src/ui/premium';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function Row({ d, title }: { d: Departure; title: string }) {
  const t = timing(d);
  return (
    <PressScale onPress={() => router.push({ pathname: '/handover/[id]', params: { id: d.id } })} accessibilityLabel={`${title}, ${t.label}`}>
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{title}</T>
          <Chip label={t.label} tone={t.tone} />
        </View>
        <T kind="small">{d.teamLabel} · Last day {dayLabel(d.lastDay)} · Taking over: {d.successor?.name ?? 'not named yet'}</T>
      </Card>
    </PressScale>
  );
}

export default function Handover() {
  const mine = useQuery({ queryKey: [...HANDOVER_KEY, 'mine'], queryFn: () => deskApi.myHandovers() });
  const team = useInfiniteQuery({
    queryKey: [...HANDOVER_KEY, 'list'],
    queryFn: ({ pageParam }) => deskApi.departures(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pull = usePullRefresh(() => mine.refetch(), () => team.refetch());
  const myRows = mine.data ?? [];
  const teamEmpty = team.isSuccess && !team.data.pages.some((p) => p.departures.length);
  const nothing = mine.isSuccess && !myRows.length && teamEmpty;
  const canRecord = team.data?.pages[0]?.canRecord === true;

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Handover' }} />
      <T kind="small">When someone on your team leaves, see their last day, main responsibilities, open work and handover note here.</T>
      {mine.isPending ? <ListSkeleton rows={2} /> : null}
      {mine.error && !mine.data ? <ErrorState message={errorMessage(mine.error)} onRetry={() => void mine.refetch()} /> : null}
      {nothing ? <Empty icon="people-outline" title="No handovers right now" /> : null}
      {myRows.length ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">Yours</T>
          {myRows.map((d) => <Row key={d.id} d={d} title={d.mine === 'leaving' ? 'Your handover note' : `Taking over from ${d.user.name}`} />)}
        </View>
      ) : null}
      {nothing ? null : (
        <View style={{ gap: spacing.sm }}>
          {teamEmpty ? null : <T kind="label">{canRecord ? 'People leaving' : 'Leaving your team'}</T>}
          <PagedList
            query={team}
            what="Handover"
            rowsOf={(p) => p.departures}
            empty={null}
            render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((d) => <Row key={d.id} d={d} title={d.user.name} />)}</View>}
          />
        </View>
      )}
      {canRecord ? <T kind="caption" style={{ textAlign: 'center' }}>Recording a resignation: RV web.</T> : null}
    </Screen>
  );
}
