/**
 * Roav Points — everyone's (RV web: /team/roav-points/all). The Accounts team
 * and the admin; the server refuses anyone else (everyoneViewer).
 *   GET /incentives/entries?from=&to=&person=&status=&cursor=   keyset; "Show more" = older
 *   GET /incentives/entries/totals?from=&to=&person=&status=    totals over the whole filter
 *   GET /incentives/months/:month                               statements, ranked
 *   GET /incentives/people/:earnerKey/rows?month=&cursor=       the rows behind one person
 * View only, exactly as on RV web: every number is the server's (the totals are
 * never added up from the rows on screen), and locking / approving a month is
 * the admin's, on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, incentivesApi, type EntriesTotals, type EntryFilters, type IncentiveEntry, type Statement } from '../src/api';
import { formatMonth, formatWhen, istDate, istMonth, shiftMonth } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { defaultEntryFilters, describeRow, ENTRY_MONTH_STATUS, factorsText, MONTH_STATUS_TEXT, pts, pts2, rowNotes, signedPts } from '../src/lib/roavAll';
import { ROAV_ALL_KEY } from '../src/work/keys';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Row, Screen, Segmented, T } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { DetailSkeleton, Empty, PagedList, Section, StatTile } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable } from '../src/ui/selectable';

function PersonChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{ borderWidth: 1, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card, borderRadius: radius.pill, paddingVertical: 6, paddingHorizontal: 12 }}
    >
      <T kind="small" style={{ color: on ? colors.green : colors.ink }}>{label}</T>
    </Pressable>
  );
}

function Totals({ t, showPeople }: { t: EntriesTotals; showPeople: boolean }) {
  const s = t.totals;
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile icon="trophy-outline" label={`Total points · +${pts2(s.earnedPoints)} earned · ${pts2(s.reversedPoints)} reversed`} value={pts2(s.points)} />
        <StatTile icon="receipt-outline" label="Orders that earned points in this range" value={s.orders} />
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile icon="cash-outline" label="Order value ex-GST · each order counted once" value={rupees(s.orderValue)} />
        <StatTile icon="list-outline" label="Entries" value={s.entries} />
      </View>
      <T kind="caption">Points are before each month’s return and rating multipliers. The rupee incentive is worked out per month from the slab — see Month & people.</T>
      {showPeople && t.byPerson.length > 1 ? (
        <Card style={{ gap: 4 }}>
          {t.byPerson.map((p) => (
            <Row key={p.earnerKey}>
              <T kind="small" style={{ flex: 1 }}>{p.name || p.earnerKey}</T>
              <T kind="small">{pts2(p.points)} pts · {p.orders} order{p.orders === 1 ? '' : 's'}</T>
            </Row>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

function EntryCard({ e }: { e: IncentiveEntry }) {
  const reversed = e.status === 'reversed';
  const what = e.orderNumber ? e.orderNumber : e.component === 'review' ? `Google review${e.inputs?.customerName ? ` · ${e.inputs.customerName}` : ''}` : '—';
  return (
    <Card style={{ gap: 4 }}>
      <Row>
        <T kind="bodyBold" style={{ flex: 1 }}>{e.person.name || e.person.earnerKey}</T>
        <T kind="bodyBold" style={{ color: e.points < 0 ? colors.bad : colors.ink }}>{signedPts(e.points)}</T>
      </Row>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="small">{what} · {formatWhen(e.eventAt)}</T>
        <Chip label={reversed ? 'Reversed' : 'Earned'} tone={reversed ? 'bad' : 'ok'} />
      </View>
      <T kind="small">{describeRow(e)}{e.inputs?.valueExGst != null ? ` · ${rupees(e.inputs.valueExGst)} ex-GST` : ''}</T>
      <T kind="caption">{formatMonth(e.month)} · {ENTRY_MONTH_STATUS[e.monthStatus] ?? e.monthStatus}</T>
    </Card>
  );
}

function Entries() {
  const [filters, setFilters] = useState<EntryFilters>(() => defaultEntryFilters());
  const set = (patch: Partial<EntryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const totals = useQuery({ queryKey: [...ROAV_ALL_KEY, 'totals', filters], queryFn: () => incentivesApi.entriesTotals(filters) });
  const list = useInfiniteQuery({
    queryKey: [...ROAV_ALL_KEY, 'entries', filters],
    queryFn: ({ pageParam }) => incentivesApi.entries(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const people = totals.data?.people ?? [];
  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}><DateField label="From" value={filters.from} max={filters.to} onChange={(from) => { if (from && from <= filters.to) set({ from }); }} /></View>
          <View style={{ flex: 1 }}><DateField label="To" value={filters.to} min={filters.from} max={istDate()} onChange={(to) => { if (to && to >= filters.from) set({ to }); }} /></View>
        </View>
        <Segmented value={filters.status || 'all'} onChange={(v) => set({ status: v === 'all' ? '' : v })} options={[{ value: 'all', label: 'All' }, { value: 'earned', label: 'Earned' }, { value: 'reversed', label: 'Reversed' }]} />
        {people.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup">
            <PersonChip label="Everyone" on={!filters.person} onPress={() => set({ person: '' })} />
            {people.map((p) => <PersonChip key={p.earnerKey} label={p.name || p.earnerKey} on={filters.person === p.earnerKey} onPress={() => set({ person: p.earnerKey })} />)}
          </View>
        ) : null}
        <Button label="This month" onPress={() => setFilters(defaultEntryFilters())} />
      </Card>

      {totals.error && !totals.data ? <ErrorState message={errorMessage(totals.error)} onRetry={() => void totals.refetch()} /> : null}
      {totals.isPending ? <DetailSkeleton /> : null}
      {totals.data ? <Totals t={totals.data} showPeople={!filters.person} /> : null}

      <Section title="Entries">
        <PagedList
          query={list}
          what="Roav Points entries"
          rowsOf={(p) => p.entries}
          empty={<Empty icon="trophy-outline" title="No entries for these filters." />}
          render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((e) => <EntryCard key={e._id} e={e} />)}</View>}
        />
        <T kind="caption">An order’s value shows on each of its lines; the totals above count it once.</T>
      </Section>
    </>
  );
}

function StatementRowsList({ earnerKey, month }: { earnerKey: string; month: string }) {
  const rows = useInfiniteQuery({
    queryKey: [...ROAV_ALL_KEY, 'rows', earnerKey, month],
    queryFn: ({ pageParam }) => incentivesApi.statementRows(earnerKey, month, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <PagedList
      query={rows}
      what="The orders behind this statement"
      rowsOf={(p) => p.rows}
      empty={<T kind="small">No rows.</T>}
      render={(list) => (
        <View>
          {list.map((r) => {
            const notes = rowNotes(r);
            return (
              <View key={r._id} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 6, gap: 2 }}>
                <Row>
                  <T kind="small" style={{ flex: 1 }}>{r.orderNumber || '—'} · {describeRow(r)}</T>
                  <T kind="small" style={{ color: r.points < 0 ? colors.bad : colors.ink }}>{pts2(r.points)}</T>
                </Row>
                <T kind="caption">{[r.inputs?.valueExGst != null ? `${rupees(r.inputs.valueExGst)} ex-GST` : null, notes || null].filter(Boolean).join(' · ') || ' '}</T>
              </View>
            );
          })}
        </View>
      )}
    />
  );
}

function StatementCard({ s, rank, month, open, onToggle }: { s: Statement; rank: number; month: string; open: boolean; onToggle: () => void }) {
  return (
    <Card style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${s.name || s.earnerKey}: show the orders`} onPress={onToggle} style={{ gap: 6 }}>
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>{rank}. {s.name || s.earnerKey}</T>
          <T kind="bodyBold">{rupees(s.payout)}</T>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
        </Row>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={s.slab || 'Below Crank'} tone={s.slab ? 'ok' : 'grey'} />
          <Chip label={`${pts(s.finalPoints)} final pts`} tone="info" />
        </View>
        <T kind="small">
          {s.orders} order{s.orders === 1 ? '' : 's'} · {s.returnedOrders} returned · rating {s.ratingAvg != null ? `${s.ratingAvg}★ (${s.ratingCount})` : '—'}
        </T>
        <T kind="caption">
          Ledger {pts(s.ledgerPoints)} pts · factors {factorsText(s)}{s.next ? ` · ${pts(s.next.pointsToGo)} to ${s.next.name}` : ''}
        </T>
      </Pressable>
      {open ? <StatementRowsList earnerKey={s.earnerKey} month={month} /> : null}
    </Card>
  );
}

function Month() {
  const now = istMonth();
  const [month, setMonth] = useState(now);
  const [open, setOpen] = useState<string | null>(null);
  const view = useQuery({ queryKey: [...ROAV_ALL_KEY, 'month', month], queryFn: () => incentivesApi.month(month) });
  const d = view.data;
  const step = (n: number) => { setMonth(shiftMonth(month, n)); setOpen(null); };
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button label="‹" onPress={() => step(-1)} style={{ width: 48 }} />
        <T kind="h2" style={{ flex: 1, textAlign: 'center' }}>{formatMonth(month)}</T>
        <Button label="›" onPress={() => step(1)} disabled={month >= now} style={{ width: 48 }} />
      </View>
      {view.isPending ? <DetailSkeleton /> : null}
      {view.error && !d ? <ErrorState message={errorMessage(view.error)} onRetry={() => void view.refetch()} /> : null}
      {d ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={MONTH_STATUS_TEXT[d.status] ?? d.status} tone={d.status === 'approved' ? 'ok' : d.status === 'locked' ? 'warn' : 'info'} />
            <Chip label={`Rules v${d.rulesVersion}`} tone="grey" />
          </View>
          {d.champion ? (
            <Card style={{ backgroundColor: colors.warnSoft }}>
              <T kind="small" style={{ color: colors.warn }}>Incentive Champion: {d.champion.name} — {pts(d.champion.finalPoints)} pts, {rupees(d.champion.payout)}</T>
            </Card>
          ) : null}
          {d.statements.length ? (
            <>
              {d.statements.map((s, i) => (
                <StatementCard key={s.earnerKey} s={s} rank={i + 1} month={month} open={open === s.earnerKey} onToggle={() => setOpen(open === s.earnerKey ? null : s.earnerKey)} />
              ))}
              <Card>
                <Row>
                  <T kind="bodyBold">Total company cost</T>
                  <T kind="bodyBold">{rupees(d.totalPayout)}</T>
                </Row>
              </Card>
            </>
          ) : <Empty icon="trophy-outline" title="No points this month yet." />}
          {d.history.length ? (
            <View style={{ gap: 2 }}>
              {d.history.map((h) => <T key={`${h.at}${h.action}`} kind="caption">{formatWhen(h.at)} — {h.action} by {h.byName}{h.reason ? `: “${h.reason}”` : ''}</T>)}
            </View>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function RoavPointsAllContent() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'entries' | 'month'>('entries');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: ROAV_ALL_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Roav Points' }} />
      <T kind="small">Everyone’s points: each entry, its order, the amount and the totals. View only — the admin locks and approves months.</T>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'entries', label: 'All entries' }, { value: 'month', label: 'Month & people' }]} />
      {tab === 'entries' ? <Entries /> : <Month />}
    </Screen>
  );
}

/** Feature switch "Roav points" (Developer head, staff panel → Feature switches). */
export default function RoavPointsAll() {
  return <FeatureScreen feature="roav-points" name="Roav points"><RoavPointsAllContent /></FeatureScreen>;
}
