/**
 * Past (offline) sales (RV web: /team/past-sales). Sellers see the ones they
 * entered (the GTM head the team's), accounts and the admin all of them — the
 * server scopes the list and says what this person may do on each sale (`can`).
 *   GET /staff/past-sales?q&from&to&deleted&cursor   keyset pages, server-side search
 *   GET /staff/past-sales/:id                         one sale + its history
 *   DELETE /staff/past-sales/:id · POST …/restore     accounts / admin, after a yes (soft delete)
 * Every amount is the one written on the bill and saved by the server; the
 * phone adds nothing up. Add a past sale / Correct this sale open the form
 * (app/past-sale.tsx; Correct only when the sale's `can.edit`). The sheet upload
 * stays on RV web.
 *   GET /staff/past-sales/totals?from&to&seller       what each salesman sold; follows the
 *                                                     dates and salesman only, as on RV web
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, salesApi, type PastSale } from '../src/api';
import { PAST_SALE_CHANNEL, PAST_SALE_PAYMENT } from '../src/api/sales';
import { useAccess, useMe } from '../src/auth/session';
import { formatDay, formatWhen, isRealDate } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { PAST_SALES_KEY, pastSaleKey } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../src/ui';
import { Tick } from '../src/sales/QuotationFormView';
import { Empty, PagedList } from '../src/ui/kit';
import { amountQuery, listFilters } from '../src/lib/listFilters';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

const ACTION = { created: 'Entered', edited: 'Corrected', deleted: 'Deleted', restored: 'Restored' } as const;

function History({ id }: { id: string }) {
  const q = useQuery({ queryKey: pastSaleKey(id), queryFn: () => salesApi.pastSale(id) });
  if (q.isPending) return <T kind="caption">Loading history…</T>;
  if (q.error) return <T kind="caption" style={{ color: colors.bad }}>{errorMessage(q.error)}</T>;
  return (
    <>
      {(q.data.history ?? []).map((h, i) => (
        <T key={`${h.at}-${i}`} kind="caption">
          {ACTION[h.action] ?? h.action} by {h.by || 'someone'}, {formatWhen(h.at)}
          {h.changes.map((c) => `\n  ${c.field}: ${c.from || 'empty'} → ${c.to || 'empty'}`).join('')}
        </T>
      ))}
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <T kind="small" style={{ color: colors.muted, minWidth: 92 }}>{label}</T>
      <T kind="small" style={{ flex: 1 }}>{value}</T>
    </View>
  );
}

function SaleCard({ s, seesAll }: { s: PastSale; seesAll: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<null | 'delete' | 'restore'>(null);
  const change = useMutation({
    meta: { haptic: true },
    mutationFn: (what: 'delete' | 'restore') => (what === 'delete' ? salesApi.deletePastSale(s.id) : salesApi.restorePastSale(s.id)),
    // The list is re-read either way: the row changes only when the server's copy did.
    onSettled: () => {
      setAsking(null);
      void qc.invalidateQueries({ queryKey: PAST_SALES_KEY });
    },
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold">{s.customer.name}</T>
            <T kind="small">{s.items.map((i) => `${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ')}</T>
            <T kind="caption">
              {[formatDay(s.saleDate), s.invoiceNo && `Bill ${s.invoiceNo}`, PAST_SALE_PAYMENT[s.paymentMethod], s.channel ? PAST_SALE_CHANNEL[s.channel] : '',
                seesAll && `Sold by ${s.soldBy?.name || 'no salesman'}`].filter(Boolean).join(' · ')}
            </T>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <T kind="h2">{rupees(s.totalAmount)}</T>
            {s.deleted ? <Chip label="Deleted" tone="grey" /> : null}
          </View>
        </View>
      </Pressable>
      {open ? (
        <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
          {s.customer.phone ? <Fact label="Phone" value={s.customer.phone} /> : null}
          {s.customer.email ? <Fact label="Email" value={s.customer.email} /> : null}
          {s.customer.city || s.customer.state ? <Fact label="Place" value={[s.customer.city, s.customer.state].filter(Boolean).join(', ')} /> : null}
          {s.vehicle ? <Fact label="Car" value={s.vehicle} /> : null}
          {s.business ? <Fact label="Business" value={[s.business.legalName, s.business.gstin].filter(Boolean).join(' · ')} /> : null}
          <Fact label="Items total" value={rupees(s.itemsTotal)} />
          {s.discount > 0 ? <Fact label="Discount" value={rupees(s.discount)} /> : null}
          {s.gstAmount != null ? <Fact label="GST" value={rupees(s.gstAmount)} /> : null}
          <Fact label="Entered" value={`${s.enteredBy}, ${formatWhen(s.enteredAt)}${s.batchId ? ' (sheet upload)' : ''}`} />
          {s.deleted ? <Fact label="Deleted" value={`${s.deleted.by}${s.deleted.at ? `, ${formatWhen(s.deleted.at)}` : ''}`} /> : null}
          {s.items.map((i, n) => <T key={`${i.name}-${n}`} kind="small">{i.name} — {i.quantity} × {rupees(i.price)}</T>)}
          {s.amountMismatch ? <T kind="small" style={{ color: colors.warn }}>The items minus the discount do not add up to the total paid — saved as written on the bill.</T> : null}
          {s.notes ? <T kind="small">{s.notes}</T> : null}
          <T kind="bodyBold">History</T>
          <History id={s.id} />
          {s.can.edit ? <Button label="Correct this sale" icon="create-outline" onPress={() => router.push({ pathname: '/past-sale', params: { id: s.id } })} /> : null}
        </View>
      ) : null}
      {change.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(change.error)}</T> : null}
      {asking ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="small">
            {asking === 'delete'
              ? `Delete this sale (${s.customer.name}, ${rupees(s.totalAmount)})? It stops counting in the totals. You can restore it later.`
              : `Restore this sale (${s.customer.name}, ${rupees(s.totalAmount)})? It counts in the totals again.`}
          </T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={() => setAsking(null)} disabled={change.isPending} style={{ flex: 1 }} />
            <Button label={asking === 'delete' ? 'Yes, delete' : 'Yes, restore'} variant={asking === 'delete' ? 'danger' : 'primary'} loading={change.isPending}
              onPress={() => change.mutate(asking)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (s.can.delete || s.can.restore) ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {s.can.delete ? <Button label="Delete" variant="danger" icon="trash-outline" onPress={() => { change.reset(); setAsking('delete'); }} style={{ flex: 1 }} /> : null}
          {s.can.restore ? <Button label="Restore" icon="refresh-outline" onPress={() => { change.reset(); setAsking('restore'); }} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
    </Card>
  );
}

function Totals({ range, seesAll }: { range: { from: string; to: string; seller: string }; seesAll: boolean }) {
  const q = useQuery({ queryKey: [...PAST_SALES_KEY, 'totals', range], queryFn: () => salesApi.pastSaleTotals(range) });
  if (q.error && !q.data) return <ErrorState message={`Could not load the totals. ${errorMessage(q.error)}`} onRetry={() => void q.refetch()} />;
  if (!q.data) return null;
  const { sellers, total } = q.data;
  return (
    <Card style={{ gap: 6 }}>
      <T kind="caption">{!seesAll ? 'My past sales' : range.seller ? 'Past sales of this salesman' : 'All past sales'}{range.from || range.to ? ' in these dates' : ''}</T>
      <T kind="h2">{rupees(total.value)} · {total.sales} sale{total.sales === 1 ? '' : 's'}</T>
      {seesAll ? sellers.map((r) => (
        <View key={r.id ?? 'none'} style={{ flexDirection: 'row', gap: spacing.sm }}>
          <T kind="small" style={{ flex: 1 }}>{r.name}</T>
          <T kind="small">{r.sales} · {rupees(r.value)}</T>
        </View>
      )) : null}
    </Card>
  );
}

export default function PastSales() {
  const qc = useQueryClient();
  const me = useMe();
  const access = useAccess();
  // RV web's viewerOf: accounts and the admin manage every sale; the GTM head sees all.
  const manage = me?.role === 'admin' || me?.staff?.team === 'accounts';
  const seesAll = manage || (me?.staff?.team === 'sales' && me.staff.isHead === true);
  const sellers = useQuery({ queryKey: [...PAST_SALES_KEY, 'sellers'], queryFn: () => salesApi.pastSaleSellers(), enabled: manage && access.pastSales, staleTime: 5 * 60_000 });
  const list = useListFilters(listFilters.pastSales(manage ? sellers.data ?? [] : null));
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const amount = amountQuery(useDebounced(min), useDebounced(max));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [deleted, setDeleted] = useState(false);
  // A half-typed date is never sent.
  const range = { from: isRealDate(from) ? from : '', to: isRealDate(to) ? to : '' };
  const showDeleted = manage && deleted;
  const query = useInfiniteQuery({
    queryKey: [...PAST_SALES_KEY, 'list', list.query, amount, range.from, range.to, showDeleted],
    queryFn: ({ pageParam }) => salesApi.pastSales({ filters: { ...list.query, ...amount }, ...range, deleted: showDeleted, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
    enabled: access.pastSales,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PAST_SALES_KEY }));
  const summary = query.data?.pages[0]?.summary;

  return (
    <Screen {...pull}>
      <T kind="small">Sales made outside the website, entered from the bill.</T>
      <Button label="Add a past sale" icon="add-outline" variant="primary" onPress={() => router.push('/past-sale')} />
      <ListFilters list={list} placeholder="Customer, phone or bill number" />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Field label="From (YYYY-MM-DD)" value={from} onChangeText={setFrom} maxLength={10} autoCorrect={false} keyboardType="numbers-and-punctuation" /></View>
        <View style={{ flex: 1 }}><Field label="To (YYYY-MM-DD)" value={to} onChangeText={setTo} maxLength={10} autoCorrect={false} keyboardType="numbers-and-punctuation" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Field label="Bill total from (₹)" value={min} onChangeText={(t) => setMin(t.replace(/[^\d.]/g, ''))} maxLength={12} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Bill total to (₹)" value={max} onChangeText={(t) => setMax(t.replace(/[^\d.]/g, ''))} maxLength={12} keyboardType="decimal-pad" /></View>
      </View>
      {manage ? <Tick label="Show deleted sales" on={deleted} onChange={setDeleted} /> : null}
      {access.pastSales ? <Totals range={{ ...range, seller: list.query.seller ?? '' }} seesAll={seesAll} /> : null}
      {summary ? (
        <T kind="caption">
          {summary.capped ? 'More than ' : ''}{summary.count} sale{summary.count === 1 ? '' : 's'}{summary.total != null ? ` · ${rupees(summary.total)}` : ''}
        </T>
      ) : null}
      <PagedList
        query={query}
        what="Past sales"
        rowsOf={(p) => p.sales}
        empty={<Empty icon="time-outline" title="No past sales here" hint="Tap Add a past sale to enter one from its bill." />}
        render={(rows) => rows.map((s) => <SaleCard key={s.id} s={s} seesAll={seesAll} />)}
      />
    </Screen>
  );
}
