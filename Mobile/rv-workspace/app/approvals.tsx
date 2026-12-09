/**
 * Waiting for approval (accounts, admin) — the same queues and buttons as RV web:
 *   Payments        supplier payments & expenses (POST /payment-requests/:id/approve|decline)
 *   Bank transfers  a customer's transfer recorded by GTM (POST /staff/bank-transfers/:id/confirm|reject)
 *   Supplier credit a supplier refund / credit entry procurement recorded (POST /suppliers/credit/:id/approve|decline { note, rev })
 *   Supplier changes a supplier changed on an order's item (POST …/parts/:partId/review { decision, note })
 * A supplier payment that uses supplier credit shows the server's figures, and
 * the credit can be added or removed (POST /payment-requests/:id/credit, with
 * the request's rev) when its can.credit says so.
 * Every figure is the server's. Each decision asks once more ("are you sure",
 * a reason for a no), then goes to the server, which re-checks who may and
 * refuses a stale one. Nothing changes on screen until it answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, moneyApi, workApi, type BankTransfer, type CreditEntry, type PaymentRequest, type SupplierChange } from '../src/api';
import { formatDay, formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { paymentAmount } from '../src/work/format';
import { APPROVALS_KEY, HOME_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList, ReasonBox } from '../src/ui/kit';

type Tab = 'payments' | 'transfers' | 'credit' | 'changes';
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
  // Supplier credit on a waiting payment: the server works out the figures and the list is read again.
  const credit = useDecision((body: { useCredit: true } | { creditToUse: 0 }) => moneyApi.setPaymentCredit(r, body));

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

      {r.credit ? (
        <T kind="small">
          Supplier credit pays {rupees(r.credit.amount)}{r.bill != null ? ` of the ${rupees(r.bill)} bill` : ''}{r.paidByCredit ? ' — nothing to transfer; approving closes it as paid' : ''}.
        </T>
      ) : null}
      {r.can.credit && step === null ? (
        <Button
          label={r.credit ? 'Remove supplier credit' : 'Use supplier credit on it'}
          variant="ghost"
          onPress={() => credit.mutate(r.credit ? { creditToUse: 0 } : { useCredit: true })}
          loading={credit.isPending}
          disabled={act.isPending}
        />
      ) : null}
      {step === null ? (
        <Button label="See the bill and bank details" variant="ghost" icon="open-outline" onPress={() => router.push({ pathname: '/payments/[id]', params: { id: r.id } })} />
      ) : null}
      {credit.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(credit.error)}</T> : null}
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

function CreditCard({ e }: { e: CreditEntry }) {
  const [step, setStep] = useState<Step>(null);
  const act = useDecision((v: { action: 'approve' | 'decline'; note: string }) => moneyApi.decideCredit(e, v.action, v.note));
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{e.kindLabel} · {e.supplier.name}</T>
          <T kind="caption">Recorded by {e.createdByName} · {formatWhen(e.createdAt)}</T>
        </View>
        <T kind="h2">{e.amountText}</T>
      </View>
      <T kind="small">
        {[e.order ? `order ${e.order.number}` : '', e.paymentRequest ? `payment ${e.paymentRequest.number}` : '', e.methodLabel, e.reference ? `ref ${e.reference}` : '', e.date ? formatDay(e.date.slice(0, 10)) : '']
          .filter(Boolean).join(' · ')}
      </T>
      {e.note ? <T kind="small">{e.note}</T> : null}
      {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
      {step === 'reason' ? (
        <ReasonBox
          label="Why is it declined? (procurement sees this)"
          confirmLabel="Decline"
          busy={act.isPending}
          onCancel={() => setStep(null)}
          onConfirm={(note) => act.mutate({ action: 'decline', note })}
        />
      ) : step === 'confirm' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Approve {e.amountText} on {e.supplier.name}’s credit? It changes what they owe us.</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setStep(null)} style={{ flex: 1 }} disabled={act.isPending} />
            <Button label="Yes, approve" variant="primary" onPress={() => act.mutate({ action: 'approve', note: '' })} loading={act.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {e.can.decline ? <Button label="Decline" variant="danger" onPress={() => setStep('reason')} style={{ flex: 1 }} /> : null}
          {e.can.approve ? <Button label="Approve" variant="primary" onPress={() => setStep('confirm')} style={{ flex: 1 }} /> : null}
          {!e.can.approve && !e.can.decline ? <T kind="caption">Someone else decides this one.</T> : null}
        </View>
      )}
    </Card>
  );
}

function ChangeCard({ c }: { c: SupplierChange }) {
  const [rejecting, setRejecting] = useState(false);
  const act = useDecision(async (v: { decision: 'approve' | 'reject'; note: string }) => {
    await moneyApi.reviewPart(c.orderId, c.itemId, c.partId, v);
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{c.from || 'No supplier'} → {c.to || 'removed'}</T>
      <T kind="small">Order {c.orderNumber} · {c.itemName}{c.what ? ` (${c.what})` : ''}</T>
      <T kind="caption">Changed by {c.changedByName || '—'}{c.changedAt ? ` · ${formatWhen(c.changedAt)}` : ''}{c.reason ? ` · ${c.reason}` : ''}</T>
      {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
      {rejecting ? (
        <ReasonBox
          label="Why is this supplier change rejected? (procurement and the admin see this)"
          confirmLabel="Reject change"
          busy={act.isPending}
          onCancel={() => setRejecting(false)}
          onConfirm={(note) => act.mutate({ decision: 'reject', note })}
        />
      ) : c.can.review ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Reject" variant="danger" onPress={() => setRejecting(true)} style={{ flex: 1 }} disabled={act.isPending} />
          <Button label="Approve change" variant="primary" onPress={() => act.mutate({ decision: 'approve', note: '' })} loading={act.isPending} style={{ flex: 1 }} />
        </View>
      ) : (
        <T kind="caption">Someone else reviews this one (you made the change).</T>
      )}
    </Card>
  );
}

const TABS: Tab[] = ['payments', 'transfers', 'credit', 'changes'];

export default function Approvals() {
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.includes(params.tab as Tab) ? (params.tab as Tab) : 'payments');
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
  const credits = useInfiniteQuery({
    queryKey: [...APPROVALS_KEY, 'credit'],
    queryFn: ({ pageParam }) => moneyApi.creditPending(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  const changes = useInfiniteQuery({
    queryKey: [...APPROVALS_KEY, 'changes'],
    queryFn: ({ pageParam }) => moneyApi.supplierChanges(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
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
          { value: 'transfers', label: nT != null ? `Transfers (${nT})` : 'Transfers' },
        ]}
      />
      <Segmented
        value={tab}
        onChange={setTab}
        options={[{ value: 'credit', label: 'Supplier credit' }, { value: 'changes', label: 'Supplier changes' }]}
      />
      {tab === 'payments' ? (
        <PagedList
          query={payments}
          what="Payment approvals"
          rowsOf={(p) => p.requests}
          empty={<Empty title="Nothing waiting" hint="Supplier payments and expenses to approve show here." />}
          render={(rows) => rows.map((r) => <PaymentCard key={r.id} r={r} />)}
        />
      ) : tab === 'credit' ? (
        <PagedList
          query={credits}
          what="Supplier credit"
          rowsOf={(p) => p.entries}
          empty={<Empty title="Nothing waiting" hint="Supplier refunds and credit entries recorded by procurement show here." />}
          render={(rows) => rows.map((e) => <CreditCard key={e.id} e={e} />)}
        />
      ) : tab === 'changes' ? (
        <PagedList
          query={changes}
          what="Supplier changes"
          rowsOf={(p) => p.changes}
          empty={<Empty title="Nothing waiting" hint="A supplier changed on an order’s item waits here for your review." />}
          render={(rows) => rows.map((c) => <ChangeCard key={`${c.orderId}-${c.partId}`} c={c} />)}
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
