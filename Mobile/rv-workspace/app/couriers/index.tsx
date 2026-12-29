/**
 * Courier partners — RV web /team/couriers (components/payments/CourierPartners.tsx):
 * procurement and operations keep the list and record what each courier is owed;
 * accounts sees every courier payment and approves it (from the payment itself).
 *   GET  /courier-partners?status&after              partners + what each is owed (server `totals`)
 *   POST /courier-partners/:id/active { active }     hide / bring back (never a delete)
 *   GET  /courier-partners/payments?tab&partner&cursor
 * Every rupee figure is the server's. "Add", "Edit", "Record payment" follow the
 * server's own `can` per partner (lib/roles.ts courierAdd only shapes the Add button).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, opsApi, type CourierPayment } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { courierAmountText, courierNameText } from '../../src/lib/courierExpense';
import { COURIER_TABS, courierPayLine, type CourierPartner, type CourierStatusFilter, type CourierTab } from '../../src/lib/couriers';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { Choice } from '../../src/returns/ReturnForms';
import { COURIERS_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

type View_ = 'partners' | 'payments';
const STATUS: { value: CourierStatusFilter; label: string }[] = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All' }];

function PartnerCard({ p }: { p: CourierPartner }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => opsApi.setCourierActive(p.id, !p.active),
    onSettled: () => qc.invalidateQueries({ queryKey: COURIERS_KEY }),
  });
  // On the phone the account number shows masked (the edit form reads the full one fresh).
  const pay = courierPayLine({ payment: { ...p.payment, accountNumber: '' } });
  const t = p.totals;
  return (
    <Card style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{p.name}</T>
          <T kind="small">{pay || 'Pay details not saved yet'}{p.phone ? ` · ${p.phone}` : ''}</T>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <T kind="h2">{rupees(t?.outstanding ?? 0)}</T>
          <T kind="caption">outstanding</T>
        </View>
      </View>
      {!p.active ? <View style={{ flexDirection: 'row' }}><Chip label="Inactive" /></View> : null}
      {p.bankChangedAt ? (
        <Chip label={`Bank details changed ${formatWhen(p.bankChangedAt)}${p.bankChangedBy ? ` by ${p.bankChangedBy}` : ''}`} tone="warn" icon="alert-circle-outline" />
      ) : null}
      {t ? (
        <T kind="caption">
          {rupees(t.waiting)} waiting for accounts · {rupees(t.approved)} approved{t.onHold ? ` · ${rupees(t.onHold)} on hold` : ''}{t.checking ? ` · ${rupees(t.checking)} already paid, accounts checking` : ''} · {rupees(t.paid)} paid
        </T>
      ) : null}
      {toggle.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(toggle.error)}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {p.can.recordPayment ? (
          <Button label="Record payment" variant="primary" icon="cash-outline" onPress={() => router.push({ pathname: '/couriers/pay', params: { id: p.id } })} />
        ) : null}
        {p.can.edit ? <Button label="Edit" icon="create-outline" onPress={() => router.push({ pathname: '/couriers/[id]', params: { id: p.id } })} /> : null}
      </View>
      {p.can.edit ? (
        p.active ? (
          <ConfirmButton label="Deactivate" variant="outline" confirmLabel="Yes, hide it" loading={toggle.isPending}
            question={`Hide ${p.name} from the list? Its payments stay as they are.`} onConfirm={() => toggle.mutate()} />
        ) : (
          <Button label="Reactivate" loading={toggle.isPending} onPress={() => toggle.mutate()} />
        )
      ) : null}
    </Card>
  );
}

function PaymentRow({ r }: { r: CourierPayment }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/payments/[id]', params: { id: r.id } })} accessibilityRole="button" accessibilityLabel={`${r.number}, ${r.statusLabel}`}>
      <Card style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{r.number} · {courierNameText(r)}</T>
          <T kind="bodyBold">{courierAmountText(r)}</T>
        </View>
        <T kind="caption">{formatWhen(r.createdAt)} · {r.requestedBy} ({r.teamLabel})</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={r.statusLabel} tone={r.status === 'paid' ? 'ok' : r.status === 'declined' || r.status === 'cancelled' ? 'grey' : r.status === 'incomplete' ? 'warn' : 'info'} />
          {r.paidAlready && r.status !== 'paid' ? <Chip label="Already paid" tone="ok" /> : null}
          {r.hold ? <Chip label={`On hold${r.hold.reason ? `: ${r.hold.reason}` : ''}`} tone="warn" /> : null}
        </View>
        {r.missing?.length ? <T kind="caption">Still missing: {r.missing.join(', ').toLowerCase()}</T> : null}
        {r.status === 'paid' && r.payment?.reference ? <T kind="caption">Ref {r.payment.reference}</T> : null}
      </Card>
    </Pressable>
  );
}

function Payments({ partners, canAdd }: { partners: CourierPartner[]; canAdd: boolean }) {
  const [tab, setTab] = useState<CourierTab>('pending');
  const [partner, setPartner] = useState('');
  const query = useInfiniteQuery({
    queryKey: [...COURIERS_KEY, 'payments', tab, partner],
    queryFn: ({ pageParam }) => opsApi.courierPayments(tab, partner || null, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  return (
    <>
      {canAdd ? <Button label="Add courier expense" variant="primary" icon="add-circle-outline" onPress={() => router.push('/couriers/expense')} /> : null}
      <Choice value={tab} options={COURIER_TABS} onChange={setTab} />
      {partners.length ? (
        <>
          <T kind="label">Courier partner</T>
          <Choice value={partner || 'all'} options={[{ value: 'all', label: 'All partners' }, ...partners.map((p) => ({ value: p.id, label: p.name }))]}
            onChange={(v) => setPartner(v === 'all' ? '' : v)} />
        </>
      ) : null}
      <PagedList
        query={query}
        what="Courier payments"
        rowsOf={(p) => p.requests}
        empty={<Empty icon="receipt-outline" title="No courier payments here" />}
        render={(rows) => rows.map((r) => <PaymentRow key={r.id} r={r} />)}
      />
    </>
  );
}

export default function Couriers() {
  const qc = useQueryClient();
  const access = useAccess();
  const [view, setView] = useState<View_>('partners');
  const [status, setStatus] = useState<CourierStatusFilter>('active');
  const query = useInfiniteQuery({
    queryKey: [...COURIERS_KEY, 'list', status],
    queryFn: ({ pageParam }) => opsApi.couriers(status, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter || null,
  });
  const partners = query.data?.pages.flatMap((p) => p.partners) ?? [];
  const pull = usePullRefresh(() => Promise.all([qc.invalidateQueries({ queryKey: COURIERS_KEY }), qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY })]));
  return (
    <Screen {...pull}>
      <T kind="small">
        {access.courierAdd
          ? 'Save each courier once, then record what we owe them. Accounts approves; the admin pays.'
          : 'What we owe each courier. Open a payment to approve, hold or decline it; the admin pays approved ones together.'}
      </T>
      <Segmented value={view} onChange={setView} options={[{ value: 'partners', label: 'Partners' }, { value: 'payments', label: 'Payments' }]} />
      {view === 'payments' ? <Payments partners={partners} canAdd={access.courierAdd} /> : (
        <>
          <Segmented value={status} onChange={setStatus} options={STATUS} />
          {access.courierAdd ? <Button label="Add courier partner" icon="add-circle-outline" onPress={() => router.push({ pathname: '/couriers/[id]', params: { id: 'new' } })} /> : null}
          <PagedList
            query={query}
            what="Courier partners"
            rowsOf={(p) => p.partners}
            empty={<Empty icon="bicycle-outline" title="No courier partners yet" hint={access.courierAdd ? 'Add the couriers you pay (Delhivery, DTDC…).' : undefined} />}
            render={(rows) => rows.map((p) => <PartnerCard key={p.id} p={p} />)}
          />
        </>
      )}
    </Screen>
  );
}
