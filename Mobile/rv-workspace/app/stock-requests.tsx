/** Customers waiting for a product to come back (RV web admin/stock-requests). The admin only. */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminDeskApi, errorMessage, siteLeadsApi } from '../src/api';
import type { Requester, StockKind, StockRow, StockStatus } from '../src/api/adminDesk';
import { nextPageOf } from '../src/api/marketing';
import { STOCK_TEXT } from '../src/lib/adminDesk';
import { formatWhen } from '../src/lib/dates';
import { LEAD_STATUS_LABELS, LEAD_STATUS_TONE } from '../src/lib/marketingTables';
import { bulkStatusText } from '../src/lib/siteLeads';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../src/ui';
import { ContactButtons } from '../src/ui/Contact';
import { Empty, PagedList } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { MARKETING_LEADS_KEY, STOCK_REQUESTS_KEY } from '../src/work/keys';

function Person({ p, kind }: { p: Requester; kind: StockKind }) {
  const qc = useQueryClient();
  const mark = useMutation({
    meta: { haptic: true },
    mutationFn: async (leadId: string) => {
      const r = await siteLeadsApi.bulkStatus([leadId], 'contacted');
      if (!r.successful?.length) throw new Error(bulkStatusText(r, LEAD_STATUS_LABELS.contacted));
    },
    onSettled: () => Promise.all([STOCK_REQUESTS_KEY, MARKETING_LEADS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const { leadId } = p;
  return (
    <View style={{ gap: 6 }}>
      <T kind="bodyBold">{p.user?.name || 'Guest'}</T>
      <T kind="caption">{[p.user?.email || p.email, p.phone || p.user?.phone, `asked ${formatWhen(p.createdAt)}`, p.notifiedAt ? `emailed ${formatWhen(p.notifiedAt)}` : ''].filter(Boolean).join(' · ')}</T>
      <ContactButtons phone={p.phone || p.user?.phone} email={p.user?.email || p.email} />
      {kind === 'backorder' && p.leadStatus ? <View style={{ flexDirection: 'row' }}><Chip label={LEAD_STATUS_LABELS[p.leadStatus] ?? p.leadStatus} tone={LEAD_STATUS_TONE[p.leadStatus] ?? 'grey'} /></View> : null}
      {kind === 'backorder' && leadId && p.leadStatus === 'new' ? <Button label="Mark contacted" icon="checkmark" loading={mark.isPending} onPress={() => mark.mutate(leadId)} /> : null}
      {mark.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(mark.error)}</T> : null}
    </View>
  );
}

function ProductCard({ r, kind, status }: { r: StockRow; kind: StockKind; status: StockStatus }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: [...STOCK_REQUESTS_KEY, 'people', kind, status, r.product._id, r.variantId], queryFn: () => adminDeskApi.requesters(r, kind, status), enabled: open });
  const stock = r.variantStock ?? r.product.stock;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{r.product.name}</T>
      {r.variantLabel ? <T kind="small">{r.variantLabel}</T> : null}
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Chip label={`${r.count} ${r.count === 1 ? 'person' : 'people'}`} tone="info" />
        {stock ? <Chip label={STOCK_TEXT[stock] ?? stock} tone={stock === 'out' ? 'bad' : 'ok'} /> : null}
      </View>
      <T kind="caption">Last asked {formatWhen(r.lastRequestedAt)}</T>
      <Button label={open ? 'Hide people' : 'See who asked'} icon="people-outline" onPress={() => setOpen(!open)} />
      {!open ? null : q.data ? (q.data.length ? q.data.map((p) => <Person key={p._id} p={p} kind={kind} />) : <T kind="small">Nobody on this list.</T>)
        : q.error ? <><T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T><Button label="Try again" onPress={() => void q.refetch()} /></> : <T kind="small">Loading…</T>}
    </Card>
  );
}

export default function StockRequests() {
  const qc = useQueryClient();
  const [kind, setKind] = useState<StockKind>('restock');
  const [status, setStatus] = useState<StockStatus>('pending');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: STOCK_REQUESTS_KEY }));
  const query = useInfiniteQuery({
    queryKey: [...STOCK_REQUESTS_KEY, 'list', kind, status],
    queryFn: ({ pageParam }) => adminDeskApi.stock(kind, status, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Stock requests' }} />
      <Segmented value={kind} onChange={(k) => { setKind(k); setStatus('pending'); }} options={[{ value: 'restock', label: 'Out of stock' }, { value: 'backorder', label: 'On backorder' }]} />
      <T kind="small">{kind === 'restock' ? 'Customers waiting for a product to come back. They are emailed automatically when it does.' : 'Customers on the waiting list for a backorder item. Sales contacts them; there is no automatic email.'}</T>
      <Segmented value={status} onChange={setStatus} options={[{ value: 'pending', label: 'Pending' }, { value: 'notified', label: 'Notified' }, { value: 'cancelled', label: 'Cancelled' }]} />
      <PagedList query={query} what="Stock requests" rowsOf={(p) => p.rows}
        empty={<Empty icon="notifications-outline" title="No requests here" />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <ProductCard key={`${kind}:${status}:${r.product._id}:${r.variantId ?? ''}`} r={r} kind={kind} status={status} />)}</View>} />
    </Screen>
  );
}
