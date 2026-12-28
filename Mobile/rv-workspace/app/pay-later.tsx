/**
 * B2B / B2C · Pay later (RV web /team/pay-later): approve GTM orders as B2B or B2C,
 * let an approved unpaid order ship before payment, change a type, and what is owed on
 * orders that did. Accounts and the admin act; the GTM head reads (the server's
 * `canCheck`). Totals are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type PayLaterRow, type SalesTypeRow } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { isTypeView, PAY_LATER_TABS, tabOf, VIEW_HINT, type PayLaterTab, type SalesTypeView } from '../src/lib/shipBeforePay';
import { ApproveType, ChangeType, PayLaterStatus, ShipBeforePay, TypeInfo } from '../src/orders/ShipBeforePay';
import { PAY_LATER_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Screen, T } from '../src/ui';
import { ContactButtons } from '../src/ui/Contact';
import { Empty, PagedList, StatTile } from '../src/ui/kit';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

/** The customer says they paid: accounts checks that first (the server refuses "ship before payment" meanwhile). */
function TransferWaiting() {
  const access = useAccess();
  return (
    <Pressable disabled={!access.bankTransfers} accessibilityRole={access.bankTransfers ? 'link' : undefined} onPress={() => router.push('/bank-transfers')}>
      <T kind="small" style={{ color: access.bankTransfers ? colors.green : colors.warn }}>A bank transfer is waiting for accounts to check.</T>
    </Pressable>
  );
}

function Head({ o, extra }: { o: SalesTypeRow | PayLaterRow; extra: string | null }) {
  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <T kind="bodyBold" style={{ flexShrink: 1 }}>{o.orderNumber} · {o.customer.name}</T>
        <T kind="bodyBold">{rupees(o.amount)}</T>
      </View>
      <T kind="caption">{[o.customer.city, o.customer.phone, o.salesPerson ? `sold by ${o.salesPerson}` : null, extra].filter(Boolean).join(' · ')}</T>
    </>
  );
}

function TypeRow({ o, view, canCheck }: { o: SalesTypeRow; view: SalesTypeView; canCheck: boolean }) {
  const [ship, setShip] = useState(false);
  return (
    <Card style={{ gap: spacing.sm }}>
      <Head o={o} extra={`${formatWhen(o.createdAt)} · ${o.paymentStatus === 'paid' ? 'paid' : 'not paid yet'}`} />
      <TypeInfo info={o.salesType} detail={view !== 'check'} />
      {canCheck && view === 'check' ? <ApproveType orderId={o.id} label={o.salesType.label} /> : null}
      {canCheck && o.typeChange && view !== 'b2b_unpaid' ? <ChangeType orderId={o.id} option={o.typeChange} /> : null}
      {o.bankTransferPending ? <TransferWaiting /> : null}
      {canCheck && view === 'b2b_unpaid' && !o.bankTransferPending ? (
        ship ? <ShipBeforePay orderId={o.id} /> : <Button label="Ship before payment…" icon="paper-plane-outline" onPress={() => setShip(true)} />
      ) : null}
    </Card>
  );
}

function TypeList({ view }: { view: SalesTypeView }) {
  const query = useInfiniteQuery({
    queryKey: [...PAY_LATER_KEY, view],
    queryFn: ({ pageParam }) => queuesApi.salesTypes(view, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const canCheck = !!query.data?.pages[0]?.canCheck;
  return (
    <>
      <T kind="small">{VIEW_HINT[view]}</T>
      <PagedList query={query} what="B2B / B2C" rowsOf={(p) => p.orders}
        empty={<Empty icon="checkmark-done-outline" title={view === 'check' ? 'Nothing to approve' : 'Nothing here'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((o) => <TypeRow key={o.id} o={o} view={view} canCheck={canCheck} />)}</View>} />
    </>
  );
}

function OwedList({ view }: { view: 'due' | 'paid' }) {
  const query = useInfiniteQuery({
    queryKey: [...PAY_LATER_KEY, view],
    queryFn: ({ pageParam }) => queuesApi.payLater(view, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const s = query.data?.pages[0]?.summary;
  return (
    <>
      {view === 'due' ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <StatTile label="Owed to us" value={s ? rupees(s.owed) : null} icon="hourglass-outline" loading={query.isPending} />
          <StatTile label="Orders" value={s?.count} icon="receipt-outline" loading={query.isPending} />
          <StatTile label="Late" value={s?.overdue} tone={s?.overdue ? 'bad' : 'ink'} icon="alert-circle-outline" loading={query.isPending} />
        </View>
      ) : null}
      <PagedList query={query} what="Pay later" rowsOf={(p) => p.orders}
        empty={<Empty icon="hourglass-outline" title={view === 'due' ? 'Nobody owes us' : 'None paid yet'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((o) => (
              <Card key={o.id} style={{ gap: 6 }}>
                <Head o={o} extra={o.paidAt ? `paid ${formatWhen(o.paidAt)}` : null} />
                {o.payLater ? <PayLaterStatus p={o.payLater} /> : null}
                {o.bankTransferPending ? <TransferWaiting /> : null}
                {o.payLater?.reason ? <T kind="caption">Why: {o.payLater.reason} ({o.payLater.approvedBy || 'approver not recorded'})</T> : null}
                {view === 'due' ? <ContactButtons phone={o.customer.phone} /> : null}
              </Card>
            ))}
          </View>
        )} />
    </>
  );
}

export default function PayLater() {
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ view?: string }>();
  const [tab, setTab] = useState<PayLaterTab>(tabOf(params.view));
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PAY_LATER_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'B2B / B2C · Pay later' }} />
      <ChipRow>{PAY_LATER_TABS.map((t) => <FilterChip key={t.value} label={t.label} on={t.value === tab} onPress={() => setTab(t.value)} />)}</ChipRow>
      {isTypeView(tab) ? <TypeList key={tab} view={tab} /> : <OwedList key={tab} view={tab} />}
    </Screen>
  );
}
