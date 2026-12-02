/**
 * Waiting for approval (accounts, admin) — the same queues and buttons as RV web:
 *   Payments        supplier payments & expenses (POST /payment-requests/:id/approve|decline)
 *   Bank transfers  a customer's transfer recorded by GTM (POST /staff/bank-transfers/:id/confirm|reject)
 * Every figure is the server's. Each decision asks once more ("are you sure",
 * a reason for a no), then goes to the server, which re-checks who may and
 * refuses a stale one. Nothing changes on screen until it answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, workApi, type BankTransfer, type PaymentRequest } from '../src/api';
import { formatDay, formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { paymentAmount } from '../src/work/format';
import { APPROVALS_KEY, HOME_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList, ReasonBox } from '../src/ui/kit';

type Tab = 'payments' | 'transfers';
type Step = null | 'confirm' | 'reason';

function useDecision<A>(fn: (arg: A) => Promise<void>) {
  const qc = useQueryClient();
  return useMutation({
    meta: { haptic: true },
    mutationFn: fn,
    // Approved or refused (stale, someone else did it): re-read the queue either way.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: APPROVALS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]),
  });
}

function PaymentCard({ r }: { r: PaymentRequest }) {
  const [step, setStep] = useState<Step>(null);
  const below = !!r.margin?.below;
  const act = useDecision((v: { action: 'approve' | 'decline'; note: string }) =>
    workApi.decidePayment(r, { ...v, acceptBelowMargin: v.action === 'approve' && below }));

  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{r.kind === 'supplier' ? 'Supplier payment' : r.categoryLabel || r.category}</T>
          <T kind="caption">{r.number} · {formatWhen(r.createdAt)}</T>
        </View>
        <T kind="h2">{paymentAmount(r)}</T>
      </View>
      {r.payee?.name ? <T>To <T kind="bodyBold">{r.payee.name}</T>{r.payee.method ? ` · ${r.payee.method.toUpperCase()}` : ''}</T> : null}
      {r.description ? <T kind="small">{r.description}</T> : null}
      <T kind="caption">
        Raised by {r.requestedBy} ({r.teamLabel}){r.order ? ` · order ${r.order.number}` : ''}{r.itemNames.length ? ` · ${r.itemNames.join(', ')}` : ''}
      </T>
      {r.orderCancelled ? <Chip label="Its order was cancelled — decline it" tone="bad" icon="alert-circle-outline" /> : null}
      {below ? (
        <View style={{ backgroundColor: colors.warnSoft, borderRadius: 10, padding: 10, gap: 2 }}>
          <T kind="label" style={{ color: colors.warn }}>
            Below the minimum margin ({r.margin?.pct ?? '—'}%, minimum {r.margin?.minPct}%)
          </T>
          {r.margin?.reason ? <T kind="small">Reason: {r.margin.reason}</T> : null}
        </View>
      ) : null}

      {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}

      {step === 'reason' ? (
        <ReasonBox
          label={`Why is ${r.number} declined? (the person who raised it sees this)`}
          confirmLabel="Decline"
          busy={act.isPending}
          onCancel={() => setStep(null)}
          onConfirm={(note) => act.mutate({ action: 'decline', note })}
        />
      ) : step === 'confirm' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">
            {below ? `I accept the lower margin — approve ${paymentAmount(r)}?` : `Approve ${paymentAmount(r)} to ${r.payee?.name || 'the payee'}?`}
          </T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setStep(null)} style={{ flex: 1 }} disabled={act.isPending} />
            <Button label="Yes, approve" variant="primary" onPress={() => act.mutate({ action: 'approve', note: '' })} loading={act.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {r.can.decline ? <Button label="Decline" variant="danger" onPress={() => setStep('reason')} style={{ flex: 1 }} /> : null}
          {r.can.approve ? <Button label="Approve" variant="primary" onPress={() => setStep('confirm')} style={{ flex: 1 }} /> : null}
          {!r.can.approve && !r.can.decline ? <T kind="caption">Someone else decides this one (you raised it, or it is not your team’s).</T> : null}
        </View>
      )}
    </Card>
  );
}

function TransferCard({ t }: { t: BankTransfer }) {
  const [step, setStep] = useState<Step>(null);
  const confirm = useDecision(() => workApi.confirmTransfer(t.id));
  const reject = useDecision((note: string) => workApi.rejectTransfer(t.id, note));
  const error = confirm.error ?? reject.error;

  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{t.customer.name || 'Customer'}{t.customer.city ? ` · ${t.customer.city}` : ''}</T>
          <T kind="caption">Order {t.orderNumber} · sold by {t.salesPerson || '—'}</T>
        </View>
        <T kind="h2">{rupees(t.amount)}</T>
      </View>
      <T>Reference <T kind="bodyBold">{t.reference || '—'}</T></T>
      <T kind="small">Paid on {t.paidOn ? formatDay(t.paidOn.slice(0, 10)) : '—'} · recorded by {t.recordedBy} {formatWhen(t.recordedAt)}</T>
      {t.note ? <T kind="small">Note: {t.note}</T> : null}
      {t.files.length ? <T kind="caption">{t.files.length} screenshot{t.files.length > 1 ? 's' : ''} — open on RV web to compare with the bank.</T> : null}

      {error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}

      {step === 'reason' ? (
        <ReasonBox
          label="Why is it rejected? (GTM sees this)"
          placeholder="e.g. Not in the bank statement for that day"
          confirmLabel="Reject"
          busy={reject.isPending}
          onCancel={() => setStep(null)}
          onConfirm={(note) => reject.mutate(note)}
        />
      ) : step === 'confirm' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Is {rupees(t.amount)} (ref {t.reference || '—'}) in the bank?</T>
          <T kind="small">Confirming marks the order paid.</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setStep(null)} style={{ flex: 1 }} disabled={confirm.isPending} />
            <Button label="Yes, it is in" variant="primary" onPress={() => confirm.mutate(undefined)} loading={confirm.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {t.can.reject ? <Button label="Reject" variant="danger" onPress={() => setStep('reason')} style={{ flex: 1 }} /> : null}
          {t.can.confirm ? <Button label="Confirm" variant="primary" onPress={() => setStep('confirm')} style={{ flex: 1 }} /> : null}
        </View>
      )}
    </Card>
  );
}

export default function Approvals() {
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'transfers' ? 'transfers' : 'payments');
  const [refreshing, setRefreshing] = useState(false);

  const payments = useInfiniteQuery({
    queryKey: [...APPROVALS_KEY, 'payments'],
    queryFn: ({ pageParam }) => workApi.payments(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const transfers = useInfiniteQuery({
    queryKey: [...APPROVALS_KEY, 'transfers'],
    queryFn: ({ pageParam }) => workApi.bankTransfers(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const nP = payments.data?.pages[0]?.summary?.count;
  const nT = transfers.data?.pages[0]?.summary?.count;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: APPROVALS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Waiting for approval' }} />
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'payments', label: nP != null ? `Payments (${nP})` : 'Payments' },
          { value: 'transfers', label: nT != null ? `Bank transfers (${nT})` : 'Bank transfers' },
        ]}
      />
      {tab === 'payments' ? (
        <PagedList
          query={payments}
          what="Payment approvals"
          rowsOf={(p) => p.requests}
          empty={<Empty title="Nothing waiting" hint="Supplier payments and expenses to approve show here." />}
          render={(rows) => rows.map((r) => <PaymentCard key={r.id} r={r} />)}
        />
      ) : (
        <PagedList
          query={transfers}
          what="Bank transfers"
          rowsOf={(p) => p.transfers}
          empty={<Empty title="Nothing to check" hint="Bank transfers recorded by GTM show here." />}
          render={(rows) => rows.map((t) => <TransferCard key={t.id} t={t} />)}
        />
      )}
    </Screen>
  );
}
