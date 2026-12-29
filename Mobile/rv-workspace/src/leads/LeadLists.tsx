/**
 * The website-lead and Meta-lead lists, shared by the Leads tab and Follow-ups
 * (RV web reuses TeamLeadsList / MetaLeadsList the same way — one list, one
 * follow-up record). Query keys start with ['leads', kind] so a follow-up written
 * anywhere refreshes both screens.
 */
import { useEffect } from 'react';
import { AppState, View } from 'react-native';
import { router } from 'expo-router';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, leadsApi, type LeadSort, type LeadView, type MetaLead, type WebsiteLead } from '../api';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import { cameIn, deadlineLine, emptyLeads } from '../lib/leads';
import { anyFilter, FIRST_SORT, leadDays, NO_FILTERS, type LeadFilters } from '../lib/leadFilters';
import { sheetState } from '../lib/metaLead';
import { resolvedLine } from '../lib/resolve';
import { SheetNotes } from './MetaSheet';
import { colors } from '../theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Li, T } from '../ui';
import { ListSkeleton } from '../ui/kit';
import { useScreenFocused } from '../ui/useScreenFocused';
import { Pressable } from '../ui/selectable';

export type MetaView = LeadView | 'overdue' | 'today';

function Following({ f, closed }: { f: { name: string; mine: boolean } | null; closed: boolean }) {
  if (!f && closed) return null;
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
          {l.resolved ? <T kind="caption">{resolvedLine(l.resolved, formatWhen)}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Following f={l.followingUp} closed={!!l.resolved} />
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
          <T kind="caption">{cameIn(l)}</T>
          {l.resolved ? <T kind="caption">{resolvedLine(l.resolved, formatWhen)}</T> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Following f={l.followingUp} closed={!!l.resolved} />
            {l.followUpStatus ? <Chip label={l.followUpStatus.label} tone="grey" /> : null}
            {due ? <T kind="caption" style={l.nextFollowUp?.overdue ? { color: colors.bad } : undefined}>{due}</T> : null}
            {sheetState(l) ? <Chip label={sheetState(l)} tone={l.removedFromSheet ? 'grey' : 'warn'} /> : null}
            {l.explanation?.open ? <Chip label="Question open" tone="warn" /> : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

/** New leads arrive all day: check while the list is in front, when coming back to it, and when the app is reopened. */
const LEADS_POLL_MS = 60_000;
function useLeadsPoll(kind: 'website' | 'meta'): number | false {
  const qc = useQueryClient();
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: ['leads', kind] }));
  useEffect(() => {
    if (!focused) return undefined;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void qc.invalidateQueries({ queryKey: ['leads', kind] });
    });
    return () => sub.remove();
  }, [focused, kind, qc]);
  return focused ? LEADS_POLL_MS : false;
}

function NoLeads({ view, filtered, onSeeFree }: { view: MetaView; filtered: boolean; onSeeFree: () => void }) {
  const e = emptyLeads(view, filtered);
  return (
    <Card style={{ gap: 10 }}>
      <T kind="small">{e.text}</T>
      {e.seeFree ? <Button label="See free leads" icon="people-outline" onPress={onSeeFree} /> : null}
    </Card>
  );
}

export function WebsiteList({ view, q, source, sort = FIRST_SORT, filters = NO_FILTERS, onSeeFree }: { view: LeadView; q: string; source: string; sort?: LeadSort; filters?: LeadFilters; onSeeFree: () => void }) {
  const poll = useLeadsPoll('website');
  const query = useInfiniteQuery({
    queryKey: ['leads', 'website', view, q, source, sort, filters],
    queryFn: ({ pageParam }) =>
      leadsApi.websiteList({ view, cursor: pageParam, q, source, sort, person: filters.person, followUp: filters.followUp, status: filters.status || undefined, ...leadDays(filters) }),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: poll,
  });
  if (query.isPending) return <ListSkeleton />;
  if (query.error && !query.data) {
    return (query.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Leads" /> : (
      <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
    );
  }
  const rows = query.data.pages.flatMap((p) => p.leads);
  if (!rows.length) return <NoLeads view={view} filtered={!!q || !!source || anyFilter('website', filters, view === 'resolved')} onSeeFree={onSeeFree} />;
  return (
    <>
      <Card style={{ paddingVertical: 4 }}>{rows.map((l, i) => <WebsiteLine key={l.id} l={l} last={i === rows.length - 1} />)}</Card>
      {query.hasNextPage ? <Button label="Show more" onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} /> : null}
    </>
  );
}

export function MetaList({ view, q, tab, filters = NO_FILTERS, onSeeFree }: { view: MetaView; q: string; tab?: string; filters?: LeadFilters; onSeeFree: () => void }) {
  const poll = useLeadsPoll('meta');
  const quick = view === 'overdue' || view === 'today' ? view : undefined;
  const due = quick ?? (filters.due || undefined);
  const sheetTab = tab || filters.tab || undefined;
  const base: LeadView = quick ? 'mine' : (view as LeadView);
  const query = useInfiniteQuery({
    queryKey: ['leads', 'meta', view, q, sheetTab ?? '', filters],
    queryFn: ({ pageParam }) => leadsApi.metaList({ view: base, due, cursor: pageParam, q, tab: sheetTab, person: filters.person, followUp: filters.followUp }),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: poll,
  });
  if (query.isPending) return <ListSkeleton />;
  if (query.error && !query.data) {
    return (query.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Meta leads" /> : (
      <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
    );
  }
  const rows = query.data.pages.flatMap((p) => p.leads);
  const sync = query.data.pages[0]?.sync;
  if (!rows.length) return <><SheetNotes sync={sync} /><NoLeads view={view} filtered={!!q || !!tab || anyFilter('meta', filters, view === 'resolved')} onSeeFree={onSeeFree} /></>;
  return (
    <>
      <SheetNotes sync={sync} />
      <Card style={{ paddingVertical: 4 }}>{rows.map((l, i) => <MetaLine key={l.id} l={l} last={i === rows.length - 1} />)}</Card>
      {query.hasNextPage ? <Button label="Show more" onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} /> : null}
    </>
  );
}
