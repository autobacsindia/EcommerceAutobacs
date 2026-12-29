/**
 * Extra payments received (RV web /team/extra-received): money a customer already
 * paid outside the website (UPI / bank) on top of their order, added by the
 * admin / Marketing head with a screenshot.
 *   GET /staff/extra-received?from=&to=&cursor=   (accounts, marketing, admin)
 * Every figure — each row's original / extra / new total and the totals for the
 * whole filter — is the server's. Voided entries are listed but not counted.
 * Edit and Void show when the server's `can` allows them (src/orders/ExtraActions.tsx).
 * A new entry is added on the order (src/orders/OrderExtras.tsx).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { deskApi, errorMessage, type ReceivedRow } from '../src/api';
import { deskPaths } from '../src/api/desk';
import { useAccess } from '../src/auth/session';
import { formatWhen, istDate } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { dayLabel } from '../src/lib/handover';
import { openPdf } from '../src/lib/openPdf';
import { AuthImage } from '../src/tasks/AuthImage';
import { EXTRA_RECEIVED_KEY } from '../src/work/keys';
import { ExtraActions } from '../src/orders/ExtraActions';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, T } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { Empty, PagedList } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ width: '48%', gap: 2 }}>
      <T kind="caption">{label}</T>
      <T kind="bodyBold">{value}</T>
    </View>
  );
}

function Entry({ r, canOpenOrder }: { r: ReceivedRow; canOpenOrder: boolean }) {
  const [big, setBig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const proof = r.received?.proof ?? [];
  return (
    <Card style={{ gap: spacing.sm, opacity: r.counted ? 1 : 0.65 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{r.orderNumber} · {r.customer.name}</T>
          <T kind="caption">{[r.requestedBy, formatWhen(r.requestedAt)].filter(Boolean).join(' · ')}</T>
        </View>
        <T kind="h2" style={r.counted ? undefined : { textDecorationLine: 'line-through', color: colors.muted }}>{rupees(r.amount)}</T>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={r.received?.purposeLabel || 'Product price'} tone="info" />
        <Chip label={r.received?.gst ? `GST ${rupees(r.received.gst)}` : 'No GST'} tone="grey" />
        {!r.counted ? <Chip label={r.statusLabel} tone="bad" /> : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.sm }}>
        <Figure label="Original total" value={rupees(r.originalTotal)} />
        <Figure label="New total" value={rupees(r.newTotal)} />
      </View>
      <T kind="small">{r.reason}</T>
      {r.received?.on || r.received?.reference ? (
        <T kind="caption">{[r.received.on ? `Received ${dayLabel(r.received.on)}` : '', r.received.reference].filter(Boolean).join(' · ')}</T>
      ) : null}
      {!r.counted && r.voided?.reason ? <T kind="caption">Voided: {r.voided.reason}</T> : null}
      {proof.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {proof.map((f, i) => {
            const url = deskPaths.receivedProof(r.id, f.id);
            return f.contentType === 'application/pdf' ? (
              <Button
                key={f.id}
                label={`Screenshot ${proof.length > 1 ? i + 1 : ''} (PDF)`.replace('  ', ' ')}
                icon="document-text-outline"
                onPress={() => {
                  setError(null);
                  deskApi.downloadFile(url, f.name || `${r.orderNumber}-proof-${i + 1}.pdf`).then((uri) => openPdf(uri, 'Payment screenshot')).catch((e: unknown) => setError(errorMessage(e)));
                }}
              />
            ) : (
              <AuthImage key={f.id} url={url} style={{ width: 72, height: 72 }} onPress={() => setBig(big === url ? null : url)} />
            );
          })}
        </View>
      ) : null}
      {big ? <AuthImage url={big} style={{ width: '100%', height: 360 }} onPress={() => setBig(null)} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <ExtraActions x={r} records={EXTRA_RECEIVED_KEY} />
      {canOpenOrder ? (
        <Button label="Open order" icon="receipt-outline" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: r.orderId, list: 'processing' } })} />
      ) : null}
    </Card>
  );
}

export default function ExtraReceived() {
  const access = useAccess();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = useInfiniteQuery({
    queryKey: [...EXTRA_RECEIVED_KEY, from, to],
    queryFn: ({ pageParam }) => deskApi.extraReceived({ from, to, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pull = usePullRefresh(() => query.refetch());
  const totals = query.data?.pages[0]?.totals ?? null;
  // The paid-order lists open an order; marketing has none (the server would refuse the order page).
  const canOpenOrder = access.orderLists.includes('processing');

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Extra payments received' }} />
      <T kind="small">
        Extra money a customer already paid outside the website (UPI / bank), added on their order with a screenshot. The original order stays as it was. Voided entries are shown but not counted.
      </T>
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}><DateField label="Added from" value={from} onChange={setFrom} max={to || istDate()} /></View>
          <View style={{ flex: 1 }}><DateField label="to" value={to} onChange={setTo} min={from || undefined} max={istDate()} /></View>
        </View>
        {from || to ? <Button label="Clear dates" onPress={() => { setFrom(''); setTo(''); }} /> : null}
      </Card>
      {totals ? (
        <Card style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.md }}>
          <Figure label="Orders" value={String(totals.orders)} />
          <Figure label="Extra received" value={rupees(totals.extraReceived)} />
          <Figure label="Original total" value={rupees(totals.originalTotal)} />
          <Figure label="New total" value={rupees(totals.newTotal)} />
          <Figure label="GST in extras" value={rupees(totals.extraGst)} />
        </Card>
      ) : null}
      <PagedList
        query={query}
        what="Extra payments received"
        rowsOf={(p) => p.entries ?? []}
        empty={<Empty icon="wallet-outline" title={`No extra payments recorded${from || to ? ' in these dates' : ' yet'}`} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <Entry key={r.id} r={r} canOpenOrder={canOpenOrder} />)}</View>}
      />
      <T kind="caption" style={{ textAlign: 'center' }}>To add an entry, open the order.</T>
    </Screen>
  );
}
