/**
 * Weekly scorecard (RV web: /team/scorecard), read only: a member sees their own
 * week, a team head their team, the admin every team. The server counts it all.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { scorecardApi, type ScoreCard } from '../src/api';
import { useSession } from '../src/auth/session';
import { useHoursOn } from '../src/hooks/useOfficeHours';
import { istDate } from '../src/lib/dates';
import { hoursText } from '../src/lib/officeHours';
import { byTeam, dayText, scoreLines, weekText } from '../src/lib/scorecard';
import { SCORECARD_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Li, Screen, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { TeamPicker } from '../src/ui/TeamPicker';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function Person({ p, current }: { p: ScoreCard; current: boolean }) {
  const lines = scoreLines(p, current);
  return (
    <Card style={{ paddingVertical: spacing.md }}>
      <T kind="h2">{p.name}</T>
      <T kind="caption">{p.role} · {p.teamLabel}</T>
      {p.joinedOn ? <View style={{ flexDirection: 'row', marginTop: 6 }}><Chip label={`New, joined ${dayText(p.joinedOn)}`} tone="info" /></View> : null}
      {lines.map((l, i) => (
        <Li key={l.label} last={i === lines.length - 1}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="body">{l.label}</T>
            {l.hint ? <T kind="caption">{l.hint}</T> : null}
          </View>
          <T kind="bodyBold" style={l.bad ? { color: colors.bad } : undefined}>{l.value}</T>
        </Li>
      ))}
    </Card>
  );
}

export default function Scorecard() {
  const { me } = useSession();
  const admin = me?.role === 'admin';
  const [week, setWeek] = useState('');
  const [team, setTeam] = useState('');
  const query = useInfiniteQuery({
    queryKey: [...SCORECARD_KEY, week, team],
    queryFn: ({ pageParam }) => scorecardApi.week({ week, team, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const pull = usePullRefresh(() => query.refetch());
  const first = query.data?.pages[0];
  const w = first?.week;
  // The hours at the end of the week on screen, so an old week shows the hours it was counted in.
  const hours = useHoursOn(w?.end ?? istDate());

  return (
    <Screen {...pull}>
      <T kind="small">
        {first?.scope === 'self' ? 'Your week' : first?.scope === 'team' ? 'Your team’s week' : 'The week'}, Monday to Sunday.
        Times count office hours only (Mon–Sat{hours ? `, ${hoursText(hours)}` : ''}).
      </T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button label="Earlier" icon="chevron-back-outline" onPress={() => w?.previous && setWeek(w.previous)} disabled={!w?.previous} style={{ flex: 1 }} />
        <View style={{ flex: 1.6 }}>
          <T kind="bodyBold" style={{ textAlign: 'center' }}>{w ? weekText(w) : '…'}</T>
          {w?.current ? <T kind="caption" style={{ textAlign: 'center' }}>This week so far</T> : null}
        </View>
        <Button label="Later" onPress={() => w?.next && setWeek(w.next)} disabled={!w?.next} style={{ flex: 1 }} />
      </View>
      {admin ? <TeamPicker value={team} onChange={(v) => setTeam(v === team ? '' : v)} /> : null}
      {admin ? <T kind="caption">{team ? 'Tap the team again to see every team.' : 'Showing every team.'}</T> : null}
      <PagedList
        query={query}
        what="Weekly scorecard"
        rowsOf={(p) => p.people}
        empty={<Empty icon="clipboard-outline" title="Nobody to show for this week" />}
        render={(people) => byTeam(people).map((g) => (
          <View key={g.label} style={{ gap: spacing.md }}>
            {first?.scope === 'all' ? <T kind="h2">{g.label}</T> : null}
            {g.people.map((p) => <Person key={p.userId} p={p} current={!!w?.current} />)}
          </View>
        ))}
      />
    </Screen>
  );
}
