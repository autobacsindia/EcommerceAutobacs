/**
 * The website-lead and Meta-lead lists, shared by the Leads tab and Follow-ups
 * (RV web reuses TeamLeadsList / MetaLeadsList the same way — one list, one
 * follow-up record). Query keys start with ['leads', kind] so a follow-up written
 * anywhere refreshes both screens.
 */
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, leadsApi, type LeadView, type MetaLead, type WebsiteLead } from '../api';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import { deadlineLine } from '../lib/leads';
import { colors } from '../theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Li, T } from '../ui';
import { ListSkeleton } from '../ui/kit';

export type MetaView = LeadView | 'overdue' | 'today';

function Following({ f }: { f: { name: string; mine: boolean } | null }) {
  if (!f) return <Chip label="Free" tone="ok" />;
  return <Chip label={f.mine ? 'Yours' : f.name} tone={f.mine ? 'info' : 'grey'} icon="person-outline" />;
}

function WebsiteLine({ l, last }: { l: WebsiteLead; last: boolean }) {
  const d = l.detail;
  const due = deadlineLine(l.nextFollowUp, formatWhen);
  const what = [d.productName, d.makeModel, d.total != null ? rupees(d.total) : null, d.city].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={() => router.push({ pathname: '/leads/[id]', params: { id: l.id } })} accessibilityRole="button" accessibilityLabel={`Lead ${l.name}`}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold" numberOfLines={1}>{l.name || 'No name'}</T>
          {what ? <T kind="small" numberOfLines={2}>{what}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Following f={l.followingUp} />
            {l.followUpStatus ? <Chip label={l.followUpStatus.label} tone="grey" /> : null}
            {due ? <T kind="caption" style={l.nextFollowUp?.overdue ? { color: colors.bad } : undefined}>{due}</T> : null}
            {l.quietDays > 0 ? <Chip label={`Quiet ${l.quietDays} d`} tone="warn" /> : null}
            <T kind="caption">{formatWhen(l.lastUpdateAt || l.createdAt)}</T>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

function MetaLine({ l, last }: { l: MetaLead; last: boolean }) {
  const due = deadlineLine(l.nextFollowUp, formatWhen);
  return (
    <Pressable onPress={() => router.push({ pathname: '/meta-leads/[id]', params: { id: l.id } })} accessibilityRole="button" accessibilityLabel={`Meta lead ${l.name}`}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold" numberOfLines={1}>{l.name || 'No name'}</T>
          <T kind="small" numberOfLines={1}>{[l.product, l.tab].filter(Boolean).join(' · ')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Following f={l.followingUp} />
            {l.followUpStatus ? <Chip label={l.followUpStatus.label} tone="grey" /> : null}
            {due ? <T kind="caption" style={l.nextFollowUp?.overdue ? { color: colors.bad } : undefined}>{due}</T> : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

export function WebsiteList({ view, q, source }: { view: LeadView; q: string; source: string }) {
  const query = useInfiniteQuery({
    queryKey: ['leads', 'website', view, q, source],
    queryFn: ({ pageParam }) => leadsApi.websiteList({ view, cursor: pageParam, q, source }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (query.isPending) return <ListSkeleton />;
  if (query.error && !query.data) {
    return (query.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Leads" /> : (
      <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
    );
  }
  const rows = query.data.pages.flatMap((p) => p.leads);
  if (!rows.length) return <Card><T kind="small">No leads here.</T></Card>;
  return (
    <>
      <Card style={{ paddingVertical: 4 }}>{rows.map((l, i) => <WebsiteLine key={l.id} l={l} last={i === rows.length - 1} />)}</Card>
      {query.hasNextPage ? <Button label="Show more" onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} /> : null}
    </>
  );
}

export function MetaList({ view, q, tab }: { view: MetaView; q: string; tab?: string }) {
  const due = view === 'overdue' || view === 'today' ? view : undefined;
  const base: LeadView = due ? 'mine' : (view as LeadView);
  const query = useInfiniteQuery({
    queryKey: ['leads', 'meta', view, q, tab ?? ''],
    queryFn: ({ pageParam }) => leadsApi.metaList({ view: base, due, cursor: pageParam, q, tab }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (query.isPending) return <ListSkeleton />;
  if (query.error && !query.data) {
    return (query.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Meta leads" /> : (
      <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
    );
  }
  const rows = query.data.pages.flatMap((p) => p.leads);
  if (!rows.length) return <Card><T kind="small">{due ? 'Nothing due. Well done.' : 'No leads here.'}</T></Card>;
  return (
    <>
      <Card style={{ paddingVertical: 4 }}>{rows.map((l, i) => <MetaLine key={l.id} l={l} last={i === rows.length - 1} />)}</Card>
      {query.hasNextPage ? <Button label="Show more" onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} /> : null}
    </>
  );
}
