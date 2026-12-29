/**
 * What an order's records say (RV web's WorkOrderPanel): the money,
 * who was credited with the sale, products changed, supplier bills, other payments and
 * supplier credit, and the full history. Every figure is the server's; a part the
 * server does not send this person is not shown. The product changes card can also
 * change a product that is out of stock (ChangeProduct.tsx).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { deskApi, errorMessage, moneyApi, ordersApi, type OrderPayments, type WorkOrder } from '../api';
import { orderFiles } from '../api/orders';
import type { ProductChange, StaffFile } from '../api/types';
import { formatDay, formatWhen, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { paymentMoney } from '../lib/money';
import { openPdf } from '../lib/openPdf';
import { collectionText, hasSummaryPdf, moneyRows, moneyWarning, netCorrections, netRows, type MoneyRow } from '../lib/orderMoney';
import { orderCreditKey, productChangesKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { ChangeProduct, SettleChange } from './ChangeProduct';
import { ProofThumbs } from './dispatchParts';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{title}</T>
      <Card style={{ gap: spacing.sm }}>{children}</Card>
    </View>
  );
}

const Rows = ({ rows }: { rows: MoneyRow[] }) => rows.map((r, i) => (
  <View key={`${r.label}-${i}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
    <T kind={r.strong ? 'bodyBold' : 'small'} style={{ flex: 1 }}>{r.label}</T>
    <T kind={r.strong ? 'bodyBold' : 'small'}>{r.value}</T>
  </View>
));

const files = (list: StaffFile[], url: (id: string) => string) => list.map((f) => ({ id: f.id, url: url(f.id), contentType: f.contentType, name: f.name }));

/** The order's money: totals, what is still to collect, what was sent back, the payment ID. */
export function OrderMoneyCard({ o }: { o: WorkOrder }) {
  const collect = collectionText(o);
  const back = netRows(o.net);
  const warning = o.money ? moneyWarning(o.money) : '';
  return (
    <Section title="Money">
      <T kind="bodyBold" style={collect.due ? { color: colors.bad } : undefined}>{collect.text}</T>
      {o.money ? <Rows rows={moneyRows(o.money, o.lines.length)} /> : null}
      {warning ? <T kind="small" style={{ color: colors.warn }}>{warning}</T> : null}
      {back.length && o.net ? (
        <View style={{ gap: 4, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line }}>
          <Rows rows={back} />
          {netCorrections(o.net).map((c) => (
            <T key={c.id} kind="caption">{[rupees(c.amount), c.reasonLabel, c.item, c.paid ? `sent back${c.paidAt ? ` on ${formatDay(istDate(new Date(c.paidAt)))}` : ''}` : 'on its way'].filter(Boolean).join(' · ')}</T>
          ))}
          {o.net.correctionsOwed > 0 ? <T kind="caption">{rupees(o.net.correctionsOwed)} of this is approved and on its way back.</T> : null}
        </View>
      ) : null}
      {o.payment?.razorpayPaymentId ? <T kind="caption">Payment ID (press and hold to copy): {o.payment.razorpayPaymentId}</T> : null}
    </Section>
  );
}

/** The paid order's summary PDF, the one the customer gets. It is not a tax invoice. */
export function SummaryPdfButton({ o }: { o: { id: string; orderNumber: string; paymentStatus: string } }) {
  const get = useMutation({
    mutationFn: async () => openPdf(await deskApi.downloadFile(orderFiles.summary(o.id), `order-summary-${o.orderNumber || o.id}.pdf`), `Order summary ${o.orderNumber}`),
  });
  if (!hasSummaryPdf(o)) return null;
  return (
    <View style={{ gap: 4 }}>
      <Button label="Download summary" icon="download-outline" loading={get.isPending} onPress={() => get.mutate()} />
      <T kind="caption">The order summary the customer gets. It is not a tax invoice.</T>
      {get.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(get.error)}</T> : null}
    </View>
  );
}

export function SaleHistoryCard({ o }: { o: WorkOrder }) {
  const h = o.saleHistory;
  if (!h?.changes?.length) return null;
  return (
    <Section title="Sale history">
      <T kind="bodyBold">{h.startedAs}</T>
      {h.changes.map((c, i) => (
        <View key={`${c.at}-${i}`} style={{ gap: 2 }}>
          <T>From {c.from ?? 'Website'} to {c.to ?? 'Website'}</T>
          <T kind="caption">Changed by {c.by || 'someone'} · {formatWhen(c.at)}</T>
          {c.note ? <T kind="small">“{c.note}”</T> : null}
          {c.proofRequired ? null : <T kind="caption">Made before proof was required</T>}
          <ProofThumbs proofs={files(c.files, (id) => orderFiles.saleProof(o.id, id))} title="Sale history proof" />
        </View>
      ))}
    </Section>
  );
}

const side = (s: ProductChange['from']) => `${s.name}${s.quantity > 1 ? ` × ${s.quantity}` : ''}`;
/** Nobody may read "more to pay" for money given away or taken back. */
export function changeMoneyText(c: Pick<ProductChange, 'money' | 'undone' | 'moneyStatus'>): string {
  if (!c.money) return '';
  const { old, new: now, difference, settlement } = c.money;
  const amounts = `Was ${rupees(old)}, now ${rupees(now)}`;
  if (c.undone) return amounts;
  const words = settlement === 'absorbed' ? `${rupees(difference)} given away`
    : difference > 0 ? `${rupees(difference)} more to pay` : difference < 0 ? `${rupees(-difference)} to go back` : 'No difference';
  return [amounts, words, c.moneyStatus].filter(Boolean).join(' · ');
}

export function ProductChangesCard({ orderId }: { orderId: string }) {
  const q = useQuery({ queryKey: productChangesKey(orderId), queryFn: () => ordersApi.productChanges(orderId), retry: 0 });
  // Refused, an older server, or nothing changed: show nothing, as on RV web.
  if (!q.data || (!q.data.changes.length && !q.data.changeable.length)) return null;
  return (
    <Section title="Product changes">
      {q.data.changeable.map((l) => <ChangeProduct key={l.lineId} orderId={orderId} line={l} channels={q.data.agreementChannels} />)}
      {q.data.invoiceNeedsReplacing ? <T kind="small" style={{ color: colors.warn }}>The GST invoice on this order still shows the old product. Accounts must upload a corrected one.</T> : null}
      {q.data.changes.map((c) => (
        <View key={c.id} style={{ gap: 4 }}>
          <T kind="bodyBold" style={c.undone ? { textDecorationLine: 'line-through', color: colors.muted } : undefined}>{side(c.from)} changed to {side(c.to)}</T>
          <T kind="caption">Changed by {c.by}, {formatWhen(c.at)}. Customer agreed ({c.agreement.howLabel}) on {formatWhen(c.agreement.at)}{c.agreement.note ? `: “${c.agreement.note}”` : ''}</T>
          {c.money ? <T kind="small">{changeMoneyText(c)}</T> : null}
          {c.absorbReason ? <T kind="small">Reason for the old price: “{c.absorbReason}”</T> : null}
          {c.waitingForPayment ? <T kind="small" style={{ color: colors.bad }}>Do not buy or send this product yet. The customer still has to pay the difference.</T> : null}
          {c.undone ? <T kind="caption">Taken back by {c.undone.by}, {formatWhen(c.undone.at)}: “{c.undone.reason}”</T> : null}
          <ProofThumbs proofs={files(c.agreement.proof, (id) => orderFiles.productProof(orderId, c.id, id))} title="Customer agreed" />
          {c.canSettle ? <SettleChange orderId={orderId} change={c} /> : null}
        </View>
      ))}
    </Section>
  );
}

const BILL_TONE = { unpaid: 'warn', part_paid: 'warn', paid: 'ok', cancelled: 'grey' } as const;

/** Supplier bills, other payments and supplier credit on the order: procurement, accounts and the admin. */
export function OrderSupplierRecords({ orderId, pay }: { orderId: string; pay: OrderPayments | undefined }) {
  const credit = useInfiniteQuery({
    queryKey: orderCreditKey(orderId),
    queryFn: ({ pageParam }) => moneyApi.orderCredit(orderId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
    retry: 0,
  });
  const other = (pay?.requests ?? []).filter((r) => r.kind === 'expense');
  const bills = pay?.bills ?? [];
  const entries = credit.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <>
      {bills.length ? (
        <Section title="Supplier bills for this order">
          {bills.map((b) => (
            <View key={b.id} style={{ gap: 4 }}>
              <T kind="bodyBold">Supplier bill {b.number}</T>
              <T kind="small">{[b.supplier.name, b.billNumber && `bill ${b.billNumber}`, b.amount == null ? 'amount not known yet' : rupees(b.amount)].filter(Boolean).join(' · ')}</T>
              <View style={{ flexDirection: 'row' }}><Chip label={b.stateLabel} tone={BILL_TONE[b.state] ?? 'grey'} /></View>
              {b.amount != null ? <T kind="caption">{[`${rupees(b.paid)} paid`, b.owed ? `${rupees(b.owed)} owed` : '', b.waiting ? `${rupees(b.waiting)} waiting` : ''].filter(Boolean).join(' · ')}</T> : null}
              {b.payments.length ? <T kind="caption">Payments: {b.payments.map((p) => `${p.number} (${p.statusLabel.toLowerCase()})`).join(', ')}</T> : null}
            </View>
          ))}
        </Section>
      ) : null}
      {other.length ? (
        <Section title="Other payments for this order">
          {other.map((r) => (
            <View key={r.id} style={{ gap: 2 }}>
              <T kind="bodyBold">{r.number} · {paymentMoney(r)}</T>
              <T kind="caption">{[r.categoryLabel, `to ${r.payee}`, r.statusLabel].filter(Boolean).join(' · ')}</T>
              {r.status === 'on_hold' && r.hold?.note ? <T kind="caption" style={{ color: colors.warn }}>On hold: {r.hold.note}</T> : null}
              {r.status === 'declined' && r.decisionNote ? <T kind="caption" style={{ color: colors.bad }}>Declined: {r.decisionNote}</T> : null}
            </View>
          ))}
        </Section>
      ) : null}
      {entries.length ? (
        <Section title="Supplier credit">
          <T kind="caption">Credit from suppliers about this order. Only approved entries count.</T>
          {entries.map((e) => (
            <View key={e.id} style={{ gap: 2 }}>
              <T kind="bodyBold">{e.kindLabel} {e.amountText}</T>
              <T kind="caption">{[e.supplier.name, e.statusLabel, e.paymentRequest?.number, e.reference && `Ref ${e.reference}`, e.date && formatDay(e.date.slice(0, 10))].filter(Boolean).join(' · ')}</T>
              {e.note ? <T kind="small">{e.note}</T> : null}
            </View>
          ))}
          {credit.hasNextPage ? <Button label="Show older" loading={credit.isFetchingNextPage} onPress={() => void credit.fetchNextPage()} /> : null}
        </Section>
      ) : null}
      {credit.error ? <T kind="small" style={{ color: colors.warn }}>Supplier credit could not be loaded: {errorMessage(credit.error)}</T> : null}
    </>
  );
}

const FIRST = 15;
export function HistoryCard({ history }: { history: WorkOrder['history'] }) {
  const [all, setAll] = useState(false);
  if (!history.length) return null;
  return (
    <Section title={`History (${history.length})`}>
      {(all ? history : history.slice(0, FIRST)).map((h, i) => (
        <View key={`${h.at}-${i}`} style={{ gap: 2 }}>
          <T>{h.action}{h.item ? ` — ${h.item}` : ''}</T>
          <T kind="caption">{[h.by && h.team ? `${h.by} (${h.team})` : h.by, formatWhen(h.at), h.note].filter(Boolean).join(' · ')}</T>
        </View>
      ))}
      {history.length > FIRST ? <Button label={all ? 'Show less' : `Show all ${history.length}`} variant="ghost" onPress={() => setAll(!all)} /> : null}
    </Section>
  );
}
