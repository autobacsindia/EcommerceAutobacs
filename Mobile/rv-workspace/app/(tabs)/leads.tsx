/**
 * Leads tab — the GTM leads sheets from RV web:
 *   Website   people who almost bought or asked for help (/staff/leads, open ones),
 *             by source: Rexa (AI hand-overs), project enquiries, failed checkout,
 *             stuck at payment, abandoned cart, cancelled orders (?source=)
 *   Meta      Facebook/Meta form leads with a "next follow-up by" (/staff/meta-leads)
 * Who sees which is lib/roles.ts; who may follow up is the server's answer.
 * Views: All · Free (nobody following up) · Mine. Meta adds Overdue / Due today.
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, leadsApi, type LeadView, type MetaLead, type WebsiteLead } from '../../src/api';
import { useMe, useAccess } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { deadlineLine, LEAD_SOURCES } from '../../src/lib/leads';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Field, Li, Screen, Segmented, T } from '../../src/ui';
import { ListSkeleton } from '../../src/ui/kit';
import { ChipRow, FilterChip } from '../../src/ui/premium';

type Kind = 'website' | 'meta';
type MetaView = LeadView | 'overdue' | 'today';

function Following({ f }: { f: { name: string; mine: boolean } | null }) {
  if (!f) return <Chip label="Free" tone="ok" />;
  return <Chip label={f.mine ? 'Yours' : f.name} tone={f.mine ? 'info' : 'grey'} icon="person-outline" />;
}

function WebsiteLine({ l, last }: { l: WebsiteLead; last: boolean }) {
  const d = l.detail;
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

function WebsiteList({ view, q, source }: { view: LeadView; q: string; source: string }) {
  const query = useInfiniteQuery({
    queryKey: ['leads', 'website', view, q, source],
    queryFn: ({ pageParam }) => leadsApi.websiteList({ view, cursor: pageParam, q, source }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (query.isPending) return <ListSkeleton />;
  if (query.error) {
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

function MetaList({ view, q }: { view: MetaView; q: string }) {
  const due = view === 'overdue' || view === 'today' ? view : undefined;
  const base: LeadView = due ? 'mine' : (view as LeadView);
  const query = useInfiniteQuery({
    queryKey: ['leads', 'meta', view, q],
    queryFn: ({ pageParam }) => leadsApi.metaList({ view: base, due, cursor: pageParam, q }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (query.isPending) return <ListSkeleton />;
  if (query.error) {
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

export default function LeadsTab() {
  const access = useAccess();
  const kinds: Kind[] = [...(access.websiteLeads ? ['website' as const] : []), ...(access.metaLeads ? ['meta' as const] : [])];
  const [kind, setKind] = useState<Kind>(kinds[0] ?? 'website');
  // The admin follows up no leads, so “Mine” is always empty for them: open on All.
  const [view, setView] = useState<MetaView>(useMe().role === 'admin' ? 'all' : 'mine');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  const views: { value: MetaView; label: string }[] = [
    { value: 'mine', label: 'Mine' },
    { value: 'free', label: 'Free' },
    { value: 'all', label: 'All' },
    ...(kind === 'meta' ? [{ value: 'overdue' as const, label: 'Overdue' }, { value: 'today' as const, label: 'Today' }] : []),
  ];
  const safeView: MetaView = kind === 'website' && (view === 'overdue' || view === 'today') ? 'mine' : view;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try {
          await qc.invalidateQueries({ queryKey: ['leads', kind] });
        } finally {
          setRefreshing(false);
        }
      }}
    >
      <T kind="h1">Leads</T>
      {kinds.length > 1 ? (
        <Segmented value={kind} onChange={setKind} options={[{ value: 'website', label: 'Website' }, { value: 'meta', label: 'Meta' }]} />
      ) : null}
      <Segmented value={safeView} onChange={setView} options={views} />
      {kind === 'website' ? (
        <ChipRow>
          {LEAD_SOURCES.map((o) => <FilterChip key={o.value || 'all'} label={o.label} on={source === o.value} onPress={() => setSource(o.value)} />)}
        </ChipRow>
      ) : null}
      <View style={{ gap: spacing.xs }}>
        <Field
          label="Search"
          placeholder="Name, phone or product"
          value={text}
          onChangeText={(v) => {
            setText(v);
            if (!v.trim()) setQ('');
          }}
          onSubmitEditing={() => setQ(text.trim())}
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>
      {kind === 'website' ? <WebsiteList view={safeView as LeadView} q={q} source={source} /> : <MetaList view={safeView} q={q} />}
    </Screen>
  );
}
