/**
 * One order: customer (call / WhatsApp), address, items, money and records
 * (src/orders/OrderFacts.tsx), where
 * each line is up to, parcels with courier + tracking, and the history.
 *   paid lists   → GET /staff/work/orders/:id
 *   seller lists → GET /staff/sales/orders/:id (+ the work order's parcels once paid)
 * Every amount is printed exactly as the server sent it. Parcels in transit get
 * the server-allowed actions (tracking step, expected date, delivered —
 * src/orders/ParcelActions.tsx). Packing and dispatch (src/orders/DispatchForms.tsx)
 * show when the server's canShip / canDispatchOwn say so, each parcel shows the
 * photos staff attached (src/orders/ParcelDispatch.tsx), and accounts / the admin
 * get the GST invoice card (src/orders/GstInvoiceCard.tsx). Money on the order:
 * accounts approve / send back / send refunds (src/orders/RefundParts.tsx), and
 * procurement raises supplier payments, made-to-order deals and supplier parts
 * (src/orders/SupplierLine.tsx) — each only when the server allows it. The admin can
 * cancel the order or some items and refund it (src/orders/AdminOrder.tsx).
 */
import { Linking, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, ordersApi, type OrderList, type WorkOrder } from '../../src/api';
import { formatDay, formatWhen } from '../../src/lib/dates';
import { addressLine, rupees, statusLabel } from '../../src/lib/format';
import { detailKind, paymentChip, stageTone } from '../../src/lib/orders';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Li, Screen, T } from '../../src/ui';
import { ContactButtons } from '../../src/ui/Contact';
import { DetailSkeleton } from '../../src/ui/kit';
import { HistoryCard, OrderMoneyCard, OrderSupplierRecords, ProductChangesCard, SaleHistoryCard, SummaryPdfButton } from '../../src/orders/OrderFacts';
import { OverdueReason } from '../../src/orders/OverdueReason';
import { linePriceTexts } from '../../src/lib/orderMoney';
import { ParcelActions } from '../../src/orders/ParcelActions';
import { LineActions } from '../../src/orders/LineActions';
import { OwnStockForm, ShipForm } from '../../src/orders/DispatchForms';
import { PartDispatches } from '../../src/orders/PartDispatch';
import { ShipsFrom } from '../../src/orders/ShipsFrom';
import { LifeCycleCard } from '../../src/orders/LifeCycle';
import { OrderInstallerCard } from '../../src/orders/OrderInstaller';
import { useInstallerJourney } from '../../src/work/useInstallerJourney';
import { ParcelDispatch } from '../../src/orders/ParcelDispatch';
import { GstInvoiceCard } from '../../src/orders/GstInvoiceCard';
import { useAccess, useMe } from '../../src/auth/session';
import { adminOrderKey, cancellationsKey, gstInvoiceKey, orderCreditKey, orderInstallerKey, customerBankKey, orderPaymentsKey, priceCorrectionsKey, productChangesKey } from '../../src/work/keys';
import { OrderSalesType } from '../../src/orders/ShipBeforePay';
import { ReviewWhatsApp } from '../../src/orders/ReviewWhatsApp';
import { AdminOrderCard } from '../../src/orders/AdminOrder';
import { CustomerBankCard } from '../../src/orders/CustomerBank';
import { OrderExtrasCard } from '../../src/orders/OrderExtras';
import { PriceCorrectionsCard } from '../../src/orders/PriceCorrections';
import { LineRefundReview, OrderRefunds } from '../../src/orders/RefundParts';
import { OrderRating } from '../../src/orders/OrderRating';
import { LineSupplier, useOrderPayments } from '../../src/orders/SupplierLine';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { SalesPayment } from '../../src/sales/SalesPayment';

const LISTS: OrderList[] = ['mine', 'on_hold', 'processing', 'delivered'];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{title}</T>
      <Card style={{ gap: spacing.sm }}>{children}</Card>
    </View>
  );
}

function Parcels({ order }: { order: WorkOrder }) {
  const { id: orderId, parcels } = order;
  if (!parcels.length) return null;
  return (
    <Section title={`Parcels (${parcels.length})`}>
      {parcels.map((p, i) => (
        <View key={p.id} style={{ gap: 4, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <T kind="bodyBold">Parcel {p.sequence}</T>
            <Chip label={statusLabel(p.status)} tone={p.status === 'delivered' ? 'ok' : p.status === 'lost' ? 'bad' : 'info'} />
          </View>
          {p.courier || p.trackingNumber ? <T>{[p.courier, p.trackingNumber].filter(Boolean).join(' · ')}</T> : null}
          {p.items.length ? <T kind="small">{p.items.map((it) => `${it.name}${it.part ? ` (${it.part})` : ''} × ${it.quantity}`).join(', ')}</T> : null}
          {p.shippedAt ? <T kind="caption">Shipped {formatWhen(p.shippedAt)}</T> : null}
          {p.deliveredAt ? <T kind="caption">Delivered {formatWhen(p.deliveredAt)}</T> : null}
          {p.eta?.date && !p.deliveredAt ? (
            <T kind="caption" style={p.etaState === 'overdue' ? { color: colors.bad } : undefined}>
              Expected {formatDay(p.eta.date)}{p.etaState === 'overdue' ? ' — overdue' : p.etaState === 'due_today' ? ' — today' : ''}
            </T>
          ) : null}
          {p.steps?.[0] ? <T kind="caption">Latest: {p.steps[0].label} · {formatWhen(p.steps[0].at)}</T> : null}
          {p.courierUrl ? (
            <Button label="Open tracking page" icon="open-outline" onPress={() => void Linking.openURL(p.courierUrl!)} />
          ) : null}
          <OverdueReason orderId={orderId} parcel={p} />
          <ParcelDispatch order={order} parcel={p} />
          <ParcelActions orderId={orderId} parcel={p} />
        </View>
      ))}
    </Section>
  );
}

const stageKey = (o: WorkOrder) => o.lines.map((l) => `${l.itemId}:${l.stage}`).join('|');

function WorkView({ o, supplierMoney }: { o: WorkOrder; supplierMoney: boolean }) {
  // Supplier payments and deals on this order: procurement, accounts and the admin (the server decides what it sends).
  const pay = useOrderPayments(o.id, supplierMoney);
  // Accounts and the admin: each item at the order's own saved price.
  const priceOf = new Map((o.money?.lines ?? []).map((l) => [l.itemId, l]));
  return (
    <>
      <ShipsFrom order={o} />
      <Section title="Items">
        {o.lines.map((l, i) => (
          <View key={l.itemId}>
            <Li last={i === o.lines.length - 1 && !l.actions?.length}>
              <View style={{ flex: 1, gap: 2 }}>
                <T kind="bodyBold">{l.name}{l.variantLabel ? ` — ${l.variantLabel}` : ''}</T>
                <T kind="caption">{[priceOf.has(l.itemId) ? null : `× ${l.quantity}`, priceOf.has(l.itemId) ? null : rupees(l.price), l.sku, l.supplierName].filter(Boolean).join(' · ')}</T>
                {priceOf.has(l.itemId) ? linePriceTexts(priceOf.get(l.itemId)!).map((t) => <T key={t} kind="caption">{t}</T>) : null}
              </View>
              {l.stageLabel ? <Chip label={l.stageLabel} tone={stageTone(l.stage)} /> : null}
            </Li>
            <LineActions orderId={o.id} itemId={l.itemId} name={l.name} actions={l.actions} />
            <LineRefundReview orderId={o.id} itemId={l.itemId} name={l.name} actions={l.actions} />
            {supplierMoney ? <LineSupplier order={o} line={l} pay={pay.data} /> : null}
          </View>
        ))}
        {supplierMoney && pay.error ? (
          <T kind="small" style={{ color: colors.warn }}>Supplier payments could not be loaded: {errorMessage(pay.error)}</T>
        ) : null}
      </Section>
      {/* Keyed on the lines' stages so a form starts fresh whenever the order moves. */}
      {o.canDispatchOwn ? <OwnStockForm key={`own-${stageKey(o)}`} order={o} /> : null}
      <PartDispatches order={o} />
      <ProductChangesCard orderId={o.id} />
      {o.canShip ? <ShipForm key={`ship-${stageKey(o)}`} order={o} /> : null}
      <Parcels order={o} />
      {o.canRaiseReturn ? (
        <Button label="Raise a return" icon="return-down-back-outline" onPress={() => router.push({ pathname: '/return/new', params: { orderId: o.id } })} />
      ) : null}
      <OrderRefunds order={o} />
      <OrderMoneyCard o={o} />
      <PriceCorrectionsCard orderId={o.id} customer={o.customer.name} />
      {o.canSeeCustomerBank ? <CustomerBankCard orderId={o.id} /> : null}
      <SaleHistoryCard o={o} />
      {supplierMoney ? <OrderSupplierRecords orderId={o.id} pay={pay.data} /> : null}
      <HistoryCard history={o.history} />
    </>
  );
}

export default function OrderScreen() {
  const params = useLocalSearchParams<{ id: string; list?: string }>();
  const id = String(params.id ?? '');
  const list: OrderList = LISTS.includes(params.list as OrderList) ? (params.list as OrderList) : 'processing';
  const kind = detailKind(list);
  const access = useAccess();
  const installerJourney = useInstallerJourney(access);
  const isAdmin = useMe().role === 'admin';

  const work = useQuery({ queryKey: ['order', id, 'work'], queryFn: () => ordersApi.workOrder(id), enabled: kind === 'work' });
  const sales = useQuery({
    queryKey: ['order', id, 'sales'], queryFn: () => ordersApi.salesOrder(id), enabled: kind === 'sales',
    // Payments land from the customer's phone: keep an unpaid order fresh while it is open (RV web does the same).
    refetchInterval: (q) => (q.state.data?.status === 'awaiting_payment' ? 20_000 : false),
  });
  // A seller's paid order: parcels come from the work order. Optional — a refusal just hides them.
  const salesPaid = kind === 'sales' && sales.data?.paymentStatus === 'paid';
  const extra = useQuery({
    queryKey: ['order', id, 'work'],
    queryFn: () => ordersApi.workOrder(id),
    enabled: salesPaid,
    retry: (n, err) => !(err instanceof ApiError && err.status < 500) && n < 1,
  });

  const main = kind === 'work' ? work : sales;
  const qc = useQueryClient();
  const pull = usePullRefresh(
    () => main.refetch(),
    () => (salesPaid ? extra.refetch() : undefined),
    () => qc.invalidateQueries({ queryKey: orderInstallerKey(id) }),
    () => (access.gstInvoices ? qc.invalidateQueries({ queryKey: gstInvoiceKey(id) }) : undefined),
    () => (access.supplierCredit ? Promise.all([qc.invalidateQueries({ queryKey: orderPaymentsKey(id) }), qc.invalidateQueries({ queryKey: orderCreditKey(id) })]) : undefined),
    () => qc.invalidateQueries({ queryKey: productChangesKey(id) }),
    () => qc.invalidateQueries({ queryKey: customerBankKey(id) }),
    () => qc.invalidateQueries({ queryKey: priceCorrectionsKey(id) }),
    () => (isAdmin ? Promise.all([qc.invalidateQueries({ queryKey: adminOrderKey(id) }), qc.invalidateQueries({ queryKey: cancellationsKey(id) })]) : undefined),
  );
  if (main.isPending) return <DetailSkeleton />;
  if (main.error && !main.data) {
    return (
      <Screen>
        <ErrorState message={errorMessage(main.error)} onRetry={() => void main.refetch()} />
        {/* GTM and Procurement have installer steps on orders they cannot open in full; the alert lands here. */}
        <LifeCycleCard orderId={id} />
        {access.installers || installerJourney ? <OrderInstallerCard orderId={id} /> : null}
      </Screen>
    );
  }
  const o = main.data;
  const pay = paymentChip(o);
  const address = addressLine(o.shippingAddress);
  const workOrder = kind === 'work' ? work.data : extra.data;
  const summary = kind === 'work' ? work.data?.summary : sales.data?.workflowSummary;
  const summaryStage = kind === 'work' ? work.data?.summaryStage : sales.data?.workflowStage;

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: o.orderNumber }} />
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="h2">{o.orderNumber}</T>
            <T kind="caption">Placed {formatWhen(o.createdAt)}{o.paidAt ? ` · Paid ${formatWhen(o.paidAt)}` : ''}</T>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <T kind="h2">{rupees(o.totalAmount)}</T>
            <T kind="caption">Order total</T>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={pay.label} tone={pay.tone} />
          <Chip label={statusLabel(o.status)} tone="grey" />
          {summary ? <Chip label={summary} tone={stageTone(summaryStage)} /> : null}
        </View>
        {kind === 'sales' && sales.data?.hold && !access.newQuotation ? (
          <T kind="small" style={{ color: colors.warn }}>
            On hold — customer thinking{sales.data.hold.until ? ` until ${formatWhen(sales.data.hold.until)}` : ''}{sales.data.hold.note ? `: ${sales.data.hold.note}` : ''}
          </T>
        ) : null}
        <SummaryPdfButton o={o} />
        <T kind="caption">Sold by {kind === 'work' ? work.data?.soldBy : sales.data?.salesPerson}{o.source === 'website' ? ' · Website order' : ''}</T>
      </Card>

      <Section title="Customer">
        <T kind="bodyBold">{o.customer.name}</T>
        <T kind="small">{[o.customer.phone, o.customer.email].filter(Boolean).join(' · ')}</T>
        {o.customer.alternatePhone ? <T kind="small">Alt: {o.customer.alternatePhone}</T> : null}
        {address ? <T kind="small">{address}</T> : null}
        <ContactButtons phone={o.customer.phone} email={o.customer.email} />
      </Section>

      {/* GTM's call to the customer and the handover date, for everyone on the order. */}
      <LifeCycleCard orderId={o.id} />

      {/* Anyone on the order can say the customer needs an installer; Operations fills in who they found. */}
      <OrderInstallerCard orderId={o.id} />

      {/* A GTM order's B2B / B2C check and "Ship before payment" (accounts and the admin, as on RV web). */}
      {kind === 'work' && access.approvals && o.source === 'sales' ? <OrderSalesType orderId={o.id} /> : null}

      {workOrder ? (
        <WorkView o={workOrder} supplierMoney={access.supplierCredit} />
      ) : (
        <Section title="Items">
          {(sales.data?.items ?? []).map((it, i, all) => (
            <Li key={`${it.name}-${i}`} last={i === all.length - 1}>
              <View style={{ flex: 1, gap: 2 }}>
                <T kind="bodyBold">{it.name}{it.variantLabel ? ` — ${it.variantLabel}` : ''}</T>
                <T kind="caption">× {it.quantity} · {rupees(it.price)}</T>
              </View>
            </Li>
          ))}
        </Section>
      )}

      {/* Paid orders only; the server decides who sees them and who may add one. */}
      {kind === 'work' || salesPaid ? <OrderExtrasCard orderId={o.id} customer={o.customer.name} /> : null}

      {/* A seller's order still being sold: payment links, hold, cancel — the server's figures and state only. */}
      {kind === 'sales' && sales.data && access.newQuotation ? (
        <SalesPayment order={sales.data} onChanged={() => { void sales.refetch(); void qc.invalidateQueries({ queryKey: ['orders'] }); }} />
      ) : null}

      {/* Sales and the admin; the server says whether it can still be sent. */}
      {o.status === 'delivered' ? <ReviewWhatsApp orderId={o.id} /> : null}
      {kind === 'sales' || (o.source === 'sales' && o.status === 'delivered') ? <OrderRating orderId={o.id} /> : null}

      {access.gstInvoices && workOrder ? <GstInvoiceCard orderId={o.id} /> : null}

      {isAdmin ? <AdminOrderCard orderId={o.id} /> : null}

      <T kind="small" style={{ textAlign: 'center' }}>
        Supplier refunds to us are recorded on RV web.
      </T>
    </Screen>
  );
}
