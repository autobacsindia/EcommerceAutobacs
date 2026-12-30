/**
 * Website errors (GET /client-errors) — the developer team, the marketing team
 * and the admin, as on RV web: problems customers hit on the website, one row
 * per different error. The server decides which parts of the site each person
 * sees and who may mark one resolved. Tap a row for examples (site-error).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type SiteError, type SiteErrorTab } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { listFilters } from '../src/lib/listFilters';
import { cameBack, featureLabel, noiseLabel, stepLabel } from '../src/lib/siteErrors';
import { SITE_ERRORS_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { Pressable } from '../src/ui/selectable';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const EMPTY: Record<SiteErrorTab, string> = { open: 'No open errors', resolved: 'Nothing resolved yet', all: 'No errors here', noise: 'Nothing filtered' };

function ErrorCard({ e }: { e: SiteError }) {
  const back = cameBack(e);
  return (
    <Pressable onPress={() => router.push({ pathname: '/site-error', params: { id: e._id } })} accessibilityRole="button" accessibilityLabel={`Open ${stepLabel(e.step)}`}>
      <Card style={{ gap: 6 }}>
        <T kind="bodyBold">{stepLabel(e.step)}</T>
        <T kind="small" numberOfLines={3}>{e.message}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={featureLabel(e.feature)} tone={e.level === 'warning' ? 'warn' : e.feature === 'payment' || e.feature === 'checkout' ? 'bad' : 'grey'} />
          <Chip label={`${e.count} time${e.count === 1 ? '' : 's'}`} tone="grey" />
          {e.status === 'resolved' ? <Chip label="Resolved" tone="ok" /> : null}
          {back ? <Chip label={back} tone="bad" /> : null}
        </View>
        {e.status === 'noise' ? <T kind="caption">Not our code: {noiseLabel(e.noiseRule)}</T> : null}
        <T kind="caption" numberOfLines={1}>{[`last ${formatWhen(e.lastSeenAt)}`, `first ${formatWhen(e.firstSeenAt)}`, e.path].filter(Boolean).join(' · ')}</T>
      </Card>
    </Pressable>
  );
}

export default function SiteErrors() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<SiteErrorTab>('open');
  const [features, setFeatures] = useState<string[]>([]);
  const list = useListFilters(listFilters.siteErrors(features.map((f) => ({ value: f, label: featureLabel(f) }))));
  const query = useInfiniteQuery({
    queryKey: [...SITE_ERRORS_KEY, 'list', status, list.query],
    queryFn: ({ pageParam }) => queuesApi.siteErrors(status, pageParam, list.query),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  // The parts of the site this person covers, kept while another list loads so the filter stays put.
  const covers = query.data?.pages[0]?.features;
  if (covers?.length && covers.join() !== features.join()) setFeatures(covers);
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SITE_ERRORS_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Website errors' }} />
      <Segmented value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: 'all', label: 'All' }, { value: 'noise', label: 'Filtered' }]} />
      <ListFilters list={list} placeholder="Message, page or step" />
      {status === 'noise' ? <T kind="caption">Thrown by the customer’s own browser, app or extension. Not our code, and nothing we can fix.</T> : null}
      <PagedList
        query={query}
        what="Website errors"
        rowsOf={(p) => p.errors}
        empty={<Empty icon="bug-outline" title={list.narrowed ? 'Nothing matches these filters' : EMPTY[status]} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((e) => <ErrorCard key={e._id} e={e} />)}</View>}
      />
    </Screen>
  );
}
