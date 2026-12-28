/**
 * Problems log (/staff/problems): Mine · Solved · All, search, and "Report a
 * problem". Solved ones show how they were fixed, so the next person reads the
 * lesson before trying again. Who sees which is the server's call.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { filterChoices, workApi, type ProblemRow, type ProblemTab } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { PROBLEMS_KEY } from '../../src/work/keys';
import { colors } from '../../src/theme';
import { Button, Card, Chip, Li, Screen, Segmented, T } from '../../src/ui';
import { PROBLEM_TONE } from '../../src/work/tones';
import { Empty, PagedList } from '../../src/ui/kit';
import { listFilters } from '../../src/lib/listFilters';
import { ListFilters, useListFilters } from '../../src/ui/ListFilters';
import { Pressable } from '../../src/ui/selectable';



function Line({ p, last }: { p: ProblemRow; last: boolean }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/problems/[id]', params: { id: p.id } })} accessibilityRole="button" accessibilityLabel={`Problem ${p.title}, ${p.statusLabel}`}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold" numberOfLines={2}>{p.title}</T>
          {p.resolutionPreview ? <T kind="small" numberOfLines={2}>Fix: {p.resolutionPreview}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Chip label={p.statusLabel} tone={PROBLEM_TONE[p.status] ?? 'grey'} />
            {p.attemptCount ? <Chip label={`${p.attemptCount} tried`} tone="grey" /> : null}
            <T kind="caption">{[p.mine ? 'You' : p.by, p.teamLabel, formatWhen(p.updatedAt ?? p.createdAt)].filter(Boolean).join(' · ')}</T>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

export default function Problems() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<ProblemTab>('mine');
  const choices = useQuery({ queryKey: ['filter-choices', 'problems'], queryFn: () => filterChoices('problems'), staleTime: 5 * 60_000 });
  const list = useListFilters(listFilters.problems(choices.data, tab === 'solved'));
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...PROBLEMS_KEY, tab, list.query],
    queryFn: ({ pageParam }) => workApi.problems({ tab, filters: list.query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: PROBLEMS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Problems log' }} />
      <Button label="Report a problem" variant="primary" icon="add-circle-outline" onPress={() => router.push('/problems/new')} />
      <Segmented value={tab} onChange={setTab} options={[{ value: 'mine', label: 'Mine' }, { value: 'solved', label: 'Solved' }, { value: 'all', label: 'All' }]} />
      <ListFilters list={list} placeholder="What went wrong?" />
      <PagedList
        query={query}
        what="Problems log"
        rowsOf={(p) => p.problems}
        empty={<Empty icon="bulb-outline" title={list.narrowed ? 'No problems match' : tab === 'solved' ? 'No solved problems yet' : 'No problems here'} hint="Hit something that slows you down? Report it so the team learns the fix." />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((p, i) => <Line key={p.id} p={p} last={i === rows.length - 1} />)}</Card>}
      />
    </Screen>
  );
}
