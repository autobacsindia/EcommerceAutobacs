/**
 * Leads (RV web: /team/marketing/leads) — the leads sheet. The marketing team
 * and the admin (server: adminOrMarketing on /leads).
 *   GET  /leads?assignment=&bucket=&sort=newest&search=&page=   20 a page, by number (the server offers no cursor)
 *   GET  /leads/stats · /leads/reps
 *   POST /leads/bulk/claim · /leads/bulk/status                 200 at most, each asked first
 * Tap a lead to work it (marketing/lead). Nobody is given a lead by the app: a
 * person picks the leads and the name they are claimed for. After every answer
 * the list is read again, and the server's own counts of done and skipped show.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, siteLeadsApi, type SiteLeadRow } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { formatWhen } from '../../src/lib/dates';
import { LEAD_STATUS_LABELS, LEAD_STATUS_TONE, leadScore, leadSources, type LeadAssignment, type LeadBucket } from '../../src/lib/marketingTables';
import { BULK_STATUSES, bulkClaimText, bulkStatusText, customerBadge, MAX_BULK_LEADS, realEmail } from '../../src/lib/siteLeads';
import { LEAD_REPS_KEY, LEAD_STATS_KEY, MARKETING_LEADS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { FilterRow, FilterSelect } from '../../src/ui/FilterSelect';
import { Empty, PagedList } from '../../src/ui/kit';
import { Pressable } from '../../src/ui/selectable';
import { Tick } from '../../src/ui/Tick';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { listFilters } from '../../src/lib/listFilters';
import { ListFilters, useListFilters } from '../../src/ui/ListFilters';

function LeadCard({ l, picking, ticked, onTick }: { l: SiteLeadRow; picking: boolean; ticked: boolean; onTick: () => void }) {
  const score = leadScore(l.leadScore);
  const sources = leadSources(l);
  const badge = customerBadge(l);
  return (
    <Pressable
      onPress={picking ? onTick : () => router.push({ pathname: '/marketing/lead', params: { id: l._id } })}
      accessibilityRole="button"
      accessibilityLabel={picking ? `Choose ${l.name || 'lead'}` : `Open ${l.name || 'lead'}`}
    >
      <Card style={{ flexDirection: 'row', gap: spacing.sm }}>
        {picking ? <Tick on={ticked} onPress={onTick} label={`Choose ${l.name || 'lead'}`} /> : null}
        <View style={{ flex: 1, gap: 6 }}>
          <T kind="bodyBold">{l.name || 'No name'}</T>
          <T kind="small">{[l.phone, realEmail(l.email)].filter(Boolean).join(' · ') || 'No contact saved'}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={LEAD_STATUS_LABELS[l.status] ?? l.status} tone={LEAD_STATUS_TONE[l.status] ?? 'grey'} />
            <Chip label={score.label} tone={score.tone} />
            {badge ? <Chip label={badge} tone={l.hasPurchased ? 'ok' : 'grey'} /> : null}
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
        </View>
      </Card>
    </Pressable>
  );
}

function BulkBar({ ids, reps, onDone }: { ids: string[]; reps: { value: string; label: string }[]; onDone: (text: string) => void }) {
  const qc = useQueryClient();
  const [rep, setRep] = useState('');
  const repName = reps.find((r) => r.value === rep)?.label ?? '';
  const opts = { meta: { haptic: true }, onSuccess: onDone, onSettled: () => qc.invalidateQueries({ queryKey: MARKETING_LEADS_KEY }) };
  const claim = useMutation({ ...opts, mutationFn: async () => bulkClaimText(await siteLeadsApi.bulkClaim(ids, rep), repName) });
  const mark = useMutation({ ...opts, mutationFn: async (s: (typeof BULK_STATUSES)[number]) => bulkStatusText(await siteLeadsApi.bulkStatus(ids, s), LEAD_STATUS_LABELS[s]) });
  const busy = claim.isPending || mark.isPending;
  const err = claim.error ?? mark.error;
  const many = `${ids.length} lead${ids.length === 1 ? '' : 's'}`;
  if (ids.length > MAX_BULK_LEADS) return <T kind="small" style={{ color: colors.bad }}>Choose {MAX_BULK_LEADS} leads or fewer at one time.</T>;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{many} chosen</T>
      <FilterRow><FilterSelect label="Claim for" allLabel="Claim for: choose a name" value={rep} onChange={setRep} options={reps} /></FilterRow>
      <ConfirmButton
        label={rep ? `Claim for ${repName}` : 'Claim'}
        question={`Claim ${many} for ${repName}? Any that someone already has are skipped.`}
        confirmLabel="Yes, claim"
        disabled={!rep || !ids.length || busy}
        loading={claim.isPending}
        onConfirm={() => claim.mutate()}
      />
      {BULK_STATUSES.map((s) => (
        <ConfirmButton
          key={s}
          label={`Mark ${LEAD_STATUS_LABELS[s].toLowerCase()}`}
          variant={s === 'lost' ? 'danger' : 'outline'}
          question={`Mark ${many} as ${LEAD_STATUS_LABELS[s].toLowerCase()}?${s === 'lost' ? ' A lost lead is closed and cannot be moved back by hand.' : ' A lead cannot be moved back afterwards.'}`}
          confirmLabel="Yes, mark"
          disabled={!ids.length || busy}
          loading={mark.isPending && mark.variables === s}
          onConfirm={() => mark.mutate(s)}
        />
      ))}
      {err ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(err)} Check the list below before you try again.</T> : null}
    </Card>
  );
}

export default function MarketingLeads() {
  const qc = useQueryClient();
  const [assignment, setAssignment] = useState<LeadAssignment>('unassigned');
  const [bucket, setBucket] = useState<LeadBucket>('active');
  const [picked, setPicked] = useState<string[] | null>(null);
  const [done, setDone] = useState('');
  const reps = useQuery({ queryKey: LEAD_REPS_KEY, queryFn: siteLeadsApi.reps });
  const stats = useQuery({ queryKey: LEAD_STATS_KEY, queryFn: siteLeadsApi.stats });
  const names = (reps.data ?? []).map((r) => ({ value: r._id, label: r.isActive === false ? `${r.name} (inactive)` : r.name }));
  const list = useListFilters(listFilters.siteLeads(names));
  // "Not claimed" overrides an owner on the server, so an owner asks for all leads.
  const asked: LeadAssignment = list.query.rep ? 'all' : assignment;
  const search = list.query.q ?? '';
  const query = useInfiniteQuery({
    queryKey: [...MARKETING_LEADS_KEY, 'list', asked, bucket, list.query],
    queryFn: ({ pageParam }) => marketingApi.leads({ page: pageParam, assignment: asked, bucket, search, filters: list.query }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: MARKETING_LEADS_KEY }));
  const total = query.data?.pages[0]?.total;
  const shown = query.data?.pages.flatMap((p) => p.leads.map((l) => l._id)) ?? [];
  // Only leads still on screen count: a changed filter never acts on rows the person can no longer see.
  const ids = (picked ?? []).filter((id) => shown.includes(id));
  const s = stats.data;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Leads' }} />
      <Segmented value={asked} onChange={(v) => { list.set('rep', ''); setAssignment(v); }} options={[{ value: 'unassigned', label: 'Not claimed' }, { value: 'all', label: 'All leads' }]} />
      <Segmented value={bucket} onChange={setBucket} options={[{ value: 'active', label: 'Active' }, { value: 'nurture', label: 'Nurture' }, { value: 'all', label: 'All' }]} />
      <ListFilters list={list} placeholder="Name, phone or email" />
      {s ? <T kind="caption">{[s.unassigned != null ? `${s.unassigned} not claimed` : '', s.followUpDue != null ? `${s.followUpDue} follow-up due` : '', s.nurture != null ? `${s.nurture} in nurture` : ''].filter(Boolean).join(' · ')}</T> : null}
      {reps.error ? <T kind="small" style={{ color: colors.warn }}>Could not load the sales names: {errorMessage(reps.error)}</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="caption" style={{ flex: 1 }}>{typeof total === 'number' ? `${total} lead${total === 1 ? '' : 's'}${picked ? '' : ' · tap one to open it'}` : ''}</T>
        <Button label={picked ? 'Done choosing' : 'Choose several'} onPress={() => { setDone(''); setPicked(picked ? null : []); }} />
      </View>
      {done ? <T kind="small" style={{ color: colors.green }}>{done}</T> : null}
      {picked ? <BulkBar ids={ids} reps={names.filter((_, i) => reps.data?.[i]?.isActive !== false)} onDone={(text) => { setDone(text); setPicked(null); }} /> : null}
      <PagedList
        query={query}
        what="Leads"
        rowsOf={(p) => p.leads}
        empty={<Empty icon="locate-outline" title="No leads here" hint="Try All leads, or another search." />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((l) => (
              <LeadCard
                key={l._id} l={l} picking={!!picked} ticked={ids.includes(l._id)}
                onTick={() => setPicked((now) => (now?.includes(l._id) ? now.filter((x) => x !== l._id) : [...(now ?? []), l._id]))}
              />
            ))}
          </View>
        )}
      />
    </Screen>
  );
}
