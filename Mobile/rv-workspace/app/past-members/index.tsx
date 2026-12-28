/**
 * Past members (RV web: /team/past-members) — every team: people who used to
 * be on your team. The server scopes the list to the caller's own team.
 *   GET /staff/past-members?cursor   keyset pages
 */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, type PastMember } from '../../src/api';
import { dayWithYear, timeOnTeam } from '../../src/lib/people';
import { PAST_MEMBERS_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Card, Chip, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function Row({ m }: { m: PastMember }) {
  return (
    <Pressable onPress={() => router.push(`/past-members/${m.id}`)} accessibilityRole="button" accessibilityLabel={m.name || 'Past member'}>
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{m.name || 'Name not saved'}</T>
          <Chip label={m.roleLabel} />
        </View>
        <T kind="small">Last day {m.lastDay ? dayWithYear(m.lastDay) : 'not known'} · On the team {timeOnTeam(m.daysOnTeam)}</T>
      </Card>
    </Pressable>
  );
}

export default function PastMembers() {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: [...PAST_MEMBERS_KEY, 'list'],
    queryFn: ({ pageParam }) => peopleApi.pastMembers(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PAST_MEMBERS_KEY }));
  return (
    <Screen {...pull}>
      <T kind="small">People who used to be on your team. Open one to see the work they did and their handover note.</T>
      <PagedList
        query={query}
        what="Past members"
        rowsOf={(p) => p.members}
        empty={<Empty icon="person-remove-outline" title="Nobody has left this team yet" />}
        render={(rows) => rows.map((m) => <Row key={m.id} m={m} />)}
      />
    </Screen>
  );
}
