/**
 * Leads (RV web: /team/marketing/leads) — the leads sheet, to look at. The
 * marketing team and the admin (server: adminOrMarketing on /leads).
 *   GET /leads?assignment=&bucket=&sort=newest&search=&page=
 * RV web's own list read with its own defaults (Unassigned · Active · newest).
 * The server pages this list by number (20 a page; it offers no cursor), so the
 * phone asks for one page at a time — "Show more" asks for the next.
 * Read only: claiming, assigning and status changes stay on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { marketingApi, type SiteLeadRow } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { formatWhen } from '../../src/lib/dates';
import { LEAD_STATUS_LABELS, LEAD_STATUS_TONE, leadScore, leadSources, type LeadAssignment, type LeadBucket } from '../../src/lib/marketingTables';
import { MARKETING_LEADS_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Card, Chip, Field, Screen, Segmented, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function LeadCard({ l }: { l: SiteLeadRow }) {
  const score = leadScore(l.leadScore);
  const sources = leadSources(l);
  return (
    <Card style={{ gap: 6 }}>
      <T kind="bodyBold">{l.name || 'No name'}</T>
      <T kind="small">{[l.phone, l.email].filter(Boolean).join(' · ') || 'No contact saved'}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={LEAD_STATUS_LABELS[l.status] ?? l.status} tone={LEAD_STATUS_TONE[l.status] ?? 'grey'} />
        <Chip label={score.label} tone={score.tone} />
        {l.hasPurchased ? <Chip label="Has bought before" tone="ok" /> : null}
        {l.reopenCount ? <Chip label="Reopened" tone="grey" /> : null}
      </View>
      {sources.length ? <T kind="small">{sources.join(' · ')}</T> : null}
      <T kind="caption">
        {[
          l.assignedRep?.name ? `With ${l.assignedRep.name}` : 'Not claimed',
          `came in ${formatWhen(l.createdAt)}`,
          l.lastContactedAt ? `last contact ${formatWhen(l.lastContactedAt)}` : null,
          l.nextFollowUpAt ? `next follow-up ${formatWhen(l.nextFollowUpAt)}` : null,
        ].filter(Boolean).join(' · ')}
      </T>
    </Card>
  );
}

export default function MarketingLeads() {
  const qc = useQueryClient();
  const [assignment, setAssignment] = useState<LeadAssignment>('unassigned');
  const [bucket, setBucket] = useState<LeadBucket>('active');
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...MARKETING_LEADS_KEY, assignment, bucket, search],
    queryFn: ({ pageParam }) => marketingApi.leads({ page: pageParam, assignment, bucket, search }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: MARKETING_LEADS_KEY }));
  const total = query.data?.pages[0]?.total;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Leads' }} />
      <Segmented value={assignment} onChange={setAssignment} options={[{ value: 'unassigned', label: 'Not claimed' }, { value: 'all', label: 'All leads' }]} />
      <Segmented value={bucket} onChange={setBucket} options={[{ value: 'active', label: 'Active' }, { value: 'nurture', label: 'Nurture' }, { value: 'all', label: 'All' }]} />
      <Field label="Search" placeholder="Name, phone or email" value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none" returnKeyType="search" />
      {typeof total === 'number' ? <T kind="caption">{total} lead{total === 1 ? '' : 's'} · newest first · to look at only — claim and update them on RV web.</T> : null}
      <PagedList
        query={query}
        what="Leads"
        rowsOf={(p) => p.leads}
        empty={<Empty icon="locate-outline" title="No leads here" hint="Try All leads, or another search." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((l) => <LeadCard key={l._id} l={l} />)}</View>}
      />
    </Screen>
  );
}
