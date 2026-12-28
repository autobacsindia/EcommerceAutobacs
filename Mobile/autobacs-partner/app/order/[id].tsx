/**
 * One Carkart order: what is due and how to pay it, where it is, the invoice.
 * Paying happens in the phone's browser. This screen never decides that an order is
 * paid; it reads the order again when the buyer comes back and shows what we have.
 */
import { useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '../../src/api';
import { notify } from '../../src/lib/dialog';
import { formatPaise } from '../../src/lib/money';
import { useSettings } from '../../src/settings/SettingsProvider';
import { shop, type Order, type Parcel } from '../../src/shop';
import { putCart, retryShop, shopKeys } from '../../src/shop/hooks';
import { askSales, openInvoice, openWeb } from '../../src/shop/open';
import { addressText, Line, Lines, Pill, ShopProblem } from '../../src/shop/parts';
import { linkEnded, single, webLink } from '../../src/shop/rules';
import { dayLabel, orderLabel, paymentLabel, plain, skipReason, stepLabel } from '../../src/shop/words';
import { colors, spacing } from '../../src/theme';
import { Banner, Button, Card, Divider, Loading, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

const LOOK_AGAIN_MS = 10_000;
const LOOK_FOR_MS = 3 * 60_000;

export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const { update } = useSettings();
  // Set when a pay link was opened: read the order often for a few minutes.
  const [payingUntil, setPayingUntil] = useState(0);
  const q = useQuery({
    queryKey: shopKeys.order(id), queryFn: () => shop.order(id), retry: retryShop, refetchOnWindowFocus: 'always',
    refetchInterval: ({ state }) => (Date.now() < payingUntil && state.data?.payment.status !== 'paid' ? LOOK_AGAIN_MS : false),
  });
  const once = useRef(single());
  const [busy, setBusy] = useState<'again' | 'invoice' | null>(null);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ShopProblem one error={q.error} onRetry={() => void q.refetch()} />;
  const o = q.data;

  const pay = async (url: string | null) => {
    if (await openWeb(url)) setPayingUntil(Date.now() + LOOK_FOR_MS);
  };
  const run = (what: 'again' | 'invoice', fn: () => Promise<void>) => once.current(async () => {
    setBusy(what);
    try { await fn(); } catch (e) { notify(what === 'again' ? 'Could not fill your cart' : 'Could not open the invoice', errorMessage(e)); } finally { setBusy(null); }
  });
  const again = () => run('again', async () => {
    const r = await shop.again(o.id);
    putCart(qc, r.cart);
    if (r.skipped.length) notify('Some products were left out', r.skipped.map((s) => `${s.name}: ${skipReason(s.reason)}`).join('\n'));
    if (r.cart.lineCount) {
      update({ side: 'buy' }); // the cart's tabs, for an account that also sells to us
      router.navigate('/cart');
    }
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']}>
      <Stack.Screen options={{ title: o.number }} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md }} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Pill label={orderLabel(o.status)} />
          <T kind="small">{dayLabel(o.placedAt)}</T>
        </View>
        {q.isError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner> : null}
        <Payment o={o} opened={payingUntil > 0} onPay={(u) => void pay(u)} />
        {o.progress ? <Progress p={o.progress} /> : null}
        {o.parcels.map((p) => <ParcelCard key={p.number} p={p} many={o.parcels.length > 1} />)}
        <Card>
          <Lines lines={o.lines} />
          <Divider />
          <Line label="Products" value={formatPaise(o.subtotalPaise)} />
          {o.shippingPaise ? <Line label="Delivery" value={formatPaise(o.shippingPaise)} /> : null}
          {o.discountPaise ? <Line label="Discount" value={`−${formatPaise(o.discountPaise)}`} /> : null}
          <Line strong label="Total" value={formatPaise(o.totalPaise)} />
        </Card>
        {o.invoice ? (
          <Card style={{ gap: spacing.sm }}>
            <T kind="label">GST invoice</T>
            <T>{[o.invoice.number, dayLabel(o.invoice.date)].filter(Boolean).join(' · ')}</T>
            <Button small label="Open the invoice" icon="document-text-outline" variant="outline" loading={busy === 'invoice'} onPress={() => void run('invoice', () => openInvoice(o.id, o.number))} />
          </Card>
        ) : null}
        <Card style={{ gap: 4 }}>
          <T kind="label">Deliver to</T>
          <T>{addressText(o.shippingAddress)}</T>
          <Divider />
          <T kind="small">{o.company.legalName}</T>
          {o.company.gstin ? <T kind="small">{`GSTIN ${o.company.gstin}`}</T> : null}
        </Card>
        <Button label="Order again" icon="refresh" variant="outline" loading={busy === 'again'} onPress={() => void again()} />
        <Button label="Ask about this order" icon="chatbubble-outline" variant="ghost" onPress={() => void askSales(`Hello, about order ${o.number}: `)} />
      </ScrollView>
    </SafeAreaView>
  );
}

function Payment({ o, opened, onPay }: { o: Order; opened: boolean; onPay: (url: string | null) => void }) {
  const p = o.payment;
  const due = p.duePaise > 0;
  const later = p.payLater;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="label">Payment</T>
        <Pill label={paymentLabel(p.status)} />
      </View>
      {p.paidPaise ? <Line label="Received so far" value={formatPaise(p.paidPaise)} /> : null}
      {due ? <Line strong label="To pay" value={formatPaise(p.duePaise)} /> : null}
      {later ? (
        <>
          {later.overdueDays > 0 ? <Banner tone="error">{`Payment is late by ${later.overdueDays} day${later.overdueDays === 1 ? '' : 's'}. It was due on ${dayLabel(later.dueAt)}.`}</Banner>
            : <T>{later.dueAt ? `Pay later: due by ${dayLabel(later.dueAt)}.` : 'Pay later. We will tell you the due date.'}</T>}
          {due && webLink(later.url) && !linkEnded({ expiresAt: later.urlExpiresAt }) ? <Button label="Pay now" icon="open-outline" onPress={() => onPay(later.url)} /> : null}
        </>
      ) : null}
      {p.bankSlipBeingChecked ? <Banner>We are checking your bank payment slip.</Banner> : null}
      {due ? p.links.map((l) => (linkEnded(l)
        ? <T key={l.url} kind="small">{`The link to pay ${formatPaise(l.amountPaise)} has ended. Ask our sales team for a new one.`}</T>
        : (
          <View key={l.url} style={{ gap: 4 }}>
            <Button label={`Pay ${formatPaise(l.amountPaise)}`} icon="open-outline" onPress={() => onPay(l.url)} />
            {l.expiresAt ? <T kind="caption">{`This link works until ${dayLabel(l.expiresAt)}.`}</T> : null}
          </View>
        ))) : null}
      {due && opened ? <T kind="small">Already paid? It shows here once we receive the payment. Do not pay twice.</T> : null}
      {due && p.payTo ? (
        <View>
          <Divider />
          <T kind="label">{p.payTo.bank ? 'Pay by bank transfer' : p.payTo.upiId ? 'Pay by UPI' : 'How to pay'}</T>
          {p.payTo.bank ? (
            <>
              <Line label="Account name" value={p.payTo.bank.accountName} />
              <Line label="Account number" value={p.payTo.bank.accountNumber} />
              <Line label="IFSC" value={p.payTo.bank.ifsc} />
              <Line label="Bank" value={p.payTo.bank.bankName} />
            </>
          ) : null}
          {p.payTo.upiId ? <Line label="UPI ID" value={p.payTo.upiId} /> : null}
          {p.payTo.note ? <T>{p.payTo.note}</T> : null}
          {!p.payTo.bank && !p.payTo.upiId && !p.payTo.note ? <T>Ask our sales team for the payment details.</T> : null}
          <T kind="caption">{`Write ${o.number} in the payment note.`}</T>
        </View>
      ) : null}
    </Card>
  );
}

function Progress({ p }: { p: NonNullable<Order['progress']> }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Where it is</T>
      {p.onHold ? <Banner tone="warn">This order is on hold. Our team will contact you.</Banner> : null}
      {p.steps.map((s) => (
        <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Ionicons name={s.done ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={s.done ? colors.green : colors.steel} />
          <T style={{ flex: 1 }}>{stepLabel(s.key)}</T>
          <T kind="caption">{s.done ? dayLabel(s.at) : ''}</T>
        </View>
      ))}
      {p.expectedOn ? <T kind="small">{`Expected by ${dayLabel(p.expectedOn)}`}</T> : null}
    </Card>
  );
}

function ParcelCard({ p, many }: { p: Parcel; many: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Card style={{ gap: 4 }}>
      <T kind="label">{many ? `Parcel ${p.number}` : 'Parcel'}</T>
      <T>{plain(p.status)}</T>
      {p.courier || p.trackingNumber ? <Line label={p.courier || 'Courier'} value={p.trackingNumber || 'No number yet'} /> : null}
      {p.deliveredAt ? <T kind="small">{`Delivered on ${dayLabel(p.deliveredAt)}`}</T> : p.shippedAt ? <T kind="small">{`Sent on ${dayLabel(p.shippedAt)}`}</T> : null}
      {p.lines.map((l, i) => <T key={i} kind="small">{`${l.quantity} × ${l.name}`}</T>)}
      {webLink(p.trackingUrl) ? <Button small label="Track it" icon="open-outline" variant="outline" onPress={() => void openWeb(p.trackingUrl)} /> : null}
      {p.steps.length ? (
        <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8} style={{ paddingVertical: 6 }}>
          <T kind="small" style={{ color: colors.green }}>{open ? 'Hide courier updates' : 'Show courier updates'}</T>
        </Pressable>
      ) : null}
      {open ? p.steps.map((s, i) => <T key={i} kind="small">{[dayLabel(s.at), plain(s.status), s.note].filter(Boolean).join(' · ')}</T>) : null}
    </Card>
  );
}
