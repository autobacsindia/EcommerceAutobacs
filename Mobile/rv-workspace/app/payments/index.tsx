/**
 * Payments (GET /payment-requests) — every team, same list as RV web's
 * "Payments": what this person raised (accounts and heads see more — the server
 * decides). "Raise an expense" and "Pay a supplier" open the forms. Accounts
 * get the panel's own filters (To approve · With admin to pay · On hold · …)
 * and, on an approved payment, Put on hold / Release hold when the server's
 * can.hold / can.release say so (POST /payment-requests/:id/hold|release).
 * Tap a payment to open it (payments/[id]): the bank details, the bills, the
 * history, and Approve / Decline / Record payment when the server's `can`
 * allows — accounts approves, then the admin pays, as on RV web. The admin
 * opens on "To pay", like RV web's /admin/payments.
 * A request still waiting for accounts can be cancelled when the server says so (can.cancel).
 * Every amount is the server's; nothing changes on screen until it answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, filterChoices, moneyApi, teamsApi, type MyPayment, type MyPaymentTab } from '../../src/api';
import { maySeeImports } from '../../src/api/imports';
import { useAccess, useMe } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T, type Tone } from '../../src/ui';
import { Empty, NavRow, PagedList, ReasonBox } from '../../src/ui/kit';
import { listFilters } from '../../src/lib/listFilters';
import { foreignText } from '../../src/lib/listResult';
import { ListFilters, ResultLine, useListFilters } from '../../src/ui/ListFilters';
import { ToPayList } from '../../src/ui/ToPayList';

const tone = (status: string): Tone =>
  status === 'paid' ? 'ok' : status === 'declined' || status === 'cancelled' ? 'bad' : status === 'on_hold' ? 'warn' : 'info';

/** The desk's first row of filters; the rest sit under "More". */
const DESK_TOP: MyPaymentTab[] = ['to_approve', 'to_pay', 'on_hold'];
/** What the main button on a card says: the next step this person owes it (the server's `can`). */
export function nextStep(can: MyPayment['can']): { label: string; primary: boolean } {
  if (can?.approve && can?.pay) return { label: 'Open — approve or pay', primary: true };
  if (can?.approve) return { label: 'Open — approve or decline', primary: true };
  if (can?.pay) return { label: 'Open — record payment', primary: true };
  return { label: 'Open details', primary: false };
}

function amountText(p: MyPayment): string {
  if (p.rupeesPending && p.foreignAmount != null) return `${p.currency ?? ''} ${p.foreignAmount.toLocaleString('en-IN')}`.trim();
  return rupees(p.amount);
}

function PaymentCard({ p }: { p: MyPayment }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [holdStep, setHoldStep] = useState<null | 'hold' | 'release'>(null);
  const reread = () => Promise.all([qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]);
  const cancel = useMutation({
    meta: { haptic: true },
    mutationFn: () => teamsApi.cancelPayment(p.id),
    onSettled: reread,
    onSuccess: () => setAsking(false),
  });
  // Accounts: stop the admin paying an approved request for now, or let it go again.
  const hold = useMutation({
    meta: { haptic: true },
    mutationFn: (v: { action: 'hold'; note: string } | { action: 'release' }) => (v.action === 'hold' ? moneyApi.holdPayment(p.id, v.note) : moneyApi.releasePayment(p.id)),
    onSettled: () => { setHoldStep(null); return reread(); },
  });
  const step = nextStep(p.can);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold" numberOfLines={1}>{p.kind === 'supplier' ? 'Supplier payment' : p.categoryLabel || 'Expense'}</T>
          <T kind="caption">{p.number} · {formatWhen(p.createdAt)}</T>
        </View>
        <T kind="h2">{amountText(p)}</T>
      </View>
      {p.payee?.name ? <T kind="small">To {p.payee.name}{p.order ? ` · order ${p.order.number}` : ''}</T> : null}
      {p.description ? <T kind="small" numberOfLines={3}>{p.description}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={p.statusLabel} tone={tone(p.status)} />
        {p.requestedBy ? <T kind="caption">Raised by {p.requestedBy}{p.teamLabel ? ` (${p.teamLabel})` : ''}</T> : null}
      </View>
      {p.credit ? (
        <T kind="small">
          {rupees(p.credit.amount)} of it from supplier credit{p.bill != null ? ` (bill ${rupees(p.bill)})` : ''}{p.paidByCredit ? ' — nothing to transfer' : ''}
        </T>
      ) : null}
      {p.decisionNote && (p.status === 'declined' || p.status === 'on_hold') ? (
        <T kind="small" style={{ color: p.status === 'declined' ? colors.bad : colors.warn }}>{p.status === 'declined' ? 'Reason' : 'On hold'}: {p.decisionNote}</T>
      ) : null}
      <Button
        label={step.label}
        variant={step.primary ? 'primary' : 'outline'}
        icon={step.primary ? 'shield-checkmark-outline' : 'open-outline'}
        onPress={() => router.push({ pathname: '/payments/[id]', params: { id: p.id } })}
      />
      {cancel.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancel.error)}</T> : null}
      {hold.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(hold.error)}</T> : null}
      {holdStep === 'hold' ? (
        <ReasonBox
          label={`Why is ${p.number} on hold? (the admin and the requester see this)`}
          confirmLabel="Put on hold"
          busy={hold.isPending}
          onCancel={() => setHoldStep(null)}
          onConfirm={(note) => hold.mutate({ action: 'hold', note })}
        />
      ) : holdStep === 'release' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Release the hold on {p.number} ({amountText(p)})? It goes back to approved, and the admin can pay it.</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setHoldStep(null)} style={{ flex: 1 }} disabled={hold.isPending} />
            <Button label="Release hold" variant="primary" onPress={() => hold.mutate({ action: 'release' })} loading={hold.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <>
          {p.can?.hold ? <Button label="Put on hold" icon="pause-circle-outline" onPress={() => setHoldStep('hold')} /> : null}
          {p.can?.release ? <Button label="Release hold" icon="play-circle-outline" onPress={() => setHoldStep('release')} /> : null}
        </>
      )}
      {p.can?.cancel ? (
        asking ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold">Cancel {p.number}? Accounts will no longer see it.</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Keep it" onPress={() => setAsking(false)} style={{ flex: 1 }} disabled={cancel.isPending} />
              <Button label="Cancel request" variant="danger" onPress={() => cancel.mutate()} loading={cancel.isPending} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <Button label="Cancel this request" variant="ghost" icon="close-circle-outline" onPress={() => setAsking(true)} />
        )
      ) : null}
    </Card>
  );
}

export default function Payments() {
  const qc = useQueryClient();
  const access = useAccess();
  const admin = useMe().role === 'admin';
  // Accounts opens on its own job — the requests waiting for a decision (RV web /team/payments);
  // the admin on what is approved and waiting to be paid (RV web /admin/payments).
  const [tab, setTab] = useState<MyPaymentTab>(admin ? 'to_pay' : access.paymentsDesk ? 'to_approve' : 'open');
  const [refreshing, setRefreshing] = useState(false);
  const choices = useQuery({ queryKey: ['filter-choices', 'payments'], queryFn: () => filterChoices('payments'), staleTime: 5 * 60_000 });
  const list = useListFilters(listFilters.payments(choices.data, tab === 'paid' || tab === 'all', tab === 'paid'));
  const query = useInfiniteQuery({
    queryKey: [...MY_PAYMENTS_KEY, tab, list.query],
    queryFn: ({ pageParam }) => teamsApi.myPayments(tab, pageParam, list.query),
    // The admin's "To pay" is the one list of everything to pay (ToPayList), not this one.
    enabled: !(admin && tab === 'to_pay'),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Payments' }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {access.paySupplier ? <Button label="Pay a supplier" variant="primary" icon="business-outline" onPress={() => router.push('/payments/supplier')} style={{ flexGrow: 1 }} /> : null}
        <Button label="Raise an expense" variant={access.paySupplier ? 'outline' : 'primary'} icon="add-circle-outline" onPress={() => router.push('/payments/new')} style={{ flexGrow: 1 }} />
        <Button label="Fuel / travel claim" icon="car-outline" onPress={() => router.push('/payments/fuel')} style={{ flexGrow: 1 }} />
      </View>
      <Card style={{ paddingVertical: 0 }}>
        <NavRow icon="repeat-outline" label="Subscriptions and dues" hint="Tools and bills, and when each is due" last={!access.supplierCredit && !maySeeImports(access)} onPress={() => router.push('/payments/subscriptions')} />
        {maySeeImports(access) ? <NavRow icon="airplane-outline" label="Imports" hint="Where each overseas purchase is" last={!access.supplierCredit} onPress={() => router.push('/payments/imports')} /> : null}
        {access.paymentsDesk ? <NavRow icon="car-outline" label="Reimbursements" hint="By month, person and task" onPress={() => router.push('/payments/reimbursements')} /> : null}
        {admin ? <NavRow icon="layers-outline" label="Pay many in one transfer" hint="One supplier’s or courier’s bills, one payment" onPress={() => router.push('/payments/pay-many')} /> : null}
        {access.supplierCredit ? (
          <>
            <NavRow icon="receipt-outline" label="Bills we owe suppliers" hint="What is owed, due and overdue" onPress={() => router.push('/payments/bills')} />
            <NavRow icon="swap-vertical-outline" label="Supplier credit" hint="What suppliers owe us" last onPress={() => router.push('/supplier-credit')} />
          </>
        ) : null}
      </Card>
      {access.paymentsDesk ? (
        <>
          <Segmented
            value={DESK_TOP.includes(tab) ? tab : 'all'}
            onChange={setTab}
            options={admin
              ? [{ value: 'to_pay', label: 'To pay' }, { value: 'to_approve', label: 'To approve' }, { value: 'on_hold', label: 'On hold' }, { value: 'all', label: 'More' }]
              : [{ value: 'to_approve', label: 'To approve' }, { value: 'to_pay', label: 'With admin' }, { value: 'on_hold', label: 'On hold' }, { value: 'all', label: 'More' }]}
          />
          {DESK_TOP.includes(tab) ? null : (
            <Segmented value={tab} onChange={setTab} options={[{ value: 'all', label: 'All' }, { value: 'paid', label: 'Paid' }, { value: 'declined', label: 'Declined' }]} />
          )}
          {tab === 'paid' ? <Button label="Add a payment already made" icon="add-circle-outline" onPress={() => router.push('/payments/manual')} /> : null}
          {admin && tab === 'to_pay' ? null : <T kind="caption">
            {tab === 'to_pay' ? 'Approved — waiting for the admin to pay.'
              : tab === 'to_approve' ? 'Waiting for a decision. Open one to see the bill and bank details, then approve or decline.'
              : tab === 'on_hold' ? 'On hold — cannot be paid until the hold is released.' : 'Tap a payment to open it.'}
          </T>}
        </>
      ) : (
        <Segmented
          value={tab}
          onChange={setTab}
          options={[{ value: 'open', label: 'Open' }, { value: 'paid', label: 'Paid' }, { value: 'declined', label: 'Declined' }, { value: 'all', label: 'All' }]}
        />
      )}
      {admin && tab === 'to_pay' ? <ToPayList /> : <>
      <ListFilters list={list} placeholder="PR number, payee, amount, UTR or order no." />
      <ResultLine summary={query.data?.pages[0]?.summary} noun={['payment', 'payments']} also={foreignText(query.data?.pages[0]?.summary)} />
      <PagedList
        query={query}
        what="Payments"
        rowsOf={(p) => p.requests}
        empty={<Empty icon="wallet-outline" title={list.narrowed ? 'No payments match' : tab === 'open' || tab === 'to_approve' || tab === 'to_pay' ? 'Nothing waiting' : 'No payments here'} hint="Fuel, courier or a tool for work? Raise it as an expense." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => <PaymentCard key={p.id} p={p} />)}</View>}
      />
      </>}
    </Screen>
  );
}
