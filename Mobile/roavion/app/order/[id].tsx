/**
 * One order: the order-update picture ("order moment") on top, then what was
 * bought and what it cost.
 *
 * Everything here is the server's: the picture's key (GET /orders/:id → `moment`),
 * the status, the payment state and the amounts (the order's own stored snapshot,
 * never recomputed). The app never moves an order forward on its own.
 */
import { useEffect, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cancelOrder, deleteOrder, fetchGstInvoiceLink, fetchOrder, type OrderLine } from '../../src/api/account';
import { CONFIRM_POLL_MS, CONFIRM_WINDOW_MS, awaitingConfirmation, canDeleteOrder, canPayNow, canRefillCart, canReviewLine, keepConfirming, refillLines, refillResultText } from '../../src/orders/orderActions';
import { BilledToCard, DeliveryAddressCard, OrderTimeline, PriceBreakdown, RefundInfoCard, ServiceRatingCard } from '../../src/orders/OrderDetailParts';
import { useOrderPayment } from '../../src/orders/useOrderPayment';
import { WriteReviewSheet } from '../../src/reviews/ReviewParts';
import { useFeature } from '../../src/featureFlags';
import { fetchOrderReturns } from '../../src/api/returns';
import { RETURN_WINDOW_DAYS_OURS, returnableLines, statusAllowsReturn } from '../../src/returns/rules';
import { CANCEL_NOTES_MAX, CANCEL_REASONS, cancelFormProblem, cancelResultText, cancelScope, remainingCancellableUnits } from '../../src/orders/cancel';
import { Photo } from '../../src/components/ui';
import { OrderMoment } from '../../src/orders/OrderMoment';
import { ShipsFrom } from '../../src/orders/ShipsFrom';
import { OrderReturns } from '../../src/orders/OrderReturns';
import { OrderTracker } from '../../src/orders/OrderTracker';
import { ParcelTracking } from '../../src/orders/ParcelTracking';
import { orderStatus, paymentLabel } from '../../src/orders/orderStatus';
import { goBack } from '../../src/net/leave';
import { useApp } from '../../src/store';
import { colors, font, inr, radius, spacing, type, fs } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, Sheet, StripeLoader, haptic, useToast } from '../../src/ui';
import { Pressable, Text } from '../../src/ui/selectable';

export default function OrderScreen() {
  const router = useRouter();
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = typeof rawId === 'string' ? rawId : '';
  const { customer, addItem } = useApp();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [opening, setOpening] = useState(false);
  /** Index of the line being re-added ("Buy again"), so only that button spins. */
  const [adding, setAdding] = useState<number | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [refilling, setRefilling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Feature switch "Reviews" (Developer head).
  const reviewsOn = useFeature('reviews');
  /** The line whose review form is open. */
  const [reviewing, setReviewing] = useState<OrderLine | null>(null);
  /**
   * When a payment was confirmed on this screen. The order is then re-read every
   * few seconds until the server shows it paid (webhook), for at most 2 minutes.
   */
  const [confirmingSince, setConfirmingSince] = useState<number | null>(null);
  const order = useQuery({
    queryKey: ['order', id],
    queryFn: ({ signal }) => fetchOrder(id, signal),
    enabled: !!customer && !!id,
    // An order update should show the moment it's opened, not a minute later.
    staleTime: 0,
    refetchInterval: (q) => (q.state.data && keepConfirming(q.state.data, confirmingSince, Date.now()) ? CONFIRM_POLL_MS : false),
  });
  const payment = useOrderPayment({
    orderId: id,
    prefill: {
      name: order.data?.shippingAddress?.fullName || customer?.name || '',
      email: customer?.email ?? '',
      phone: order.data?.shippingAddress?.phone || customer?.phone || '',
    },
    onSettled: (outcome) => {
      if (outcome !== 'expired') setConfirmingSince(Date.now());
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['inbox'] });
      void order.refetch();
    },
  });

  // Returns on this order: their status, and which units are already spoken for.
  // Not asked before anything has shipped: there cannot be one yet.
  const returnsWanted = !!order.data && !['awaiting_payment', 'processing'].includes(order.data.status.toLowerCase());
  const returns = useQuery({
    queryKey: ['order-returns', id],
    queryFn: ({ signal }) => fetchOrderReturns(id, signal),
    enabled: !!customer && !!id && returnsWanted,
    staleTime: 0,
  });
  const [now] = useState(() => Date.now());
  // Stop watching after the window (webhook + reconciliation sweep should have run by then).
  useEffect(() => {
    if (confirmingSince === null) return;
    const t = setTimeout(() => setConfirmingSince(null), CONFIRM_WINDOW_MS);
    return () => clearTimeout(t);
  }, [confirmingSince]);

  if (!customer) {
    return (
      <View style={s.screen}>
        <EmptyState
          icon="receipt-outline"
          title="Sign in to see this order"
          body="Your orders and their updates live in your account."
          action={{ label: 'Sign in', onPress: () => router.push(`/login?next=${encodeURIComponent(`/order/${id}`)}`) }}
        />
      </View>
    );
  }

  if (order.isLoading) {
    return (
      <View style={s.screen}>
        <View style={s.sceneSkeleton} />
        <ListSkeleton rows={2} thumb={56} />
      </View>
    );
  }

  if (!order.data) {
    return (
      <View style={s.screen}>
        <ErrorState error={order.error} onRetry={() => order.refetch()} />
      </View>
    );
  }

  const o = order.data;
  const openInvoice = async () => {
    if (opening) return;
    setOpening(true);
    try {
      await WebBrowser.openBrowserAsync(await fetchGstInvoiceLink(o.id));
    } catch (err) {
      toast.show({ message: (err as Error)?.message || 'Could not open the invoice. Please try again.', tone: 'error' });
    } finally {
      setOpening(false);
    }
  };
  /**
   * Re-add one line to the cart, with the exact option that was bought. Nothing
   * says "added" until the server has added it (it may refuse: out of stock, or
   * an option that no longer exists).
   */
  const buyAgain = async (item: OrderLine, index: number) => {
    if (!item.productId || adding !== null) return;
    setAdding(index);
    try {
      await addItem(item.productId, 1, item.variantId);
      haptic.success();
      toast.show({ message: 'Added to cart', tone: 'success', action: { label: 'View cart', onPress: () => router.push('/(tabs)/cart') } });
    } catch (err) {
      haptic.error();
      toast.show({ message: (err as Error)?.message || 'Could not add this to your cart.', tone: 'error' });
    } finally {
      setAdding(null);
    }
  };

  /** The server decides if the order can still be cancelled, and what is refunded. */
  const submitCancel = async () => {
    if (cancelling) return; // a double tap must not send two cancels
    const problem = cancelFormProblem(reason, notes);
    if (problem) return setCancelError(problem);
    setCancelling(true);
    setCancelError('');
    try {
      const res = await cancelOrder(o.id, reason, notes);
      setCancelOpen(false);
      haptic.success();
      toast.show({ message: cancelResultText(res, o.paymentStatus), tone: 'success' });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['inbox'] });
      // Refreshes this order and its parcels (a packed box may have been opened).
      await queryClient.invalidateQueries({ queryKey: ['order', o.id] });
    } catch (err) {
      haptic.error();
      setCancelError((err as Error)?.message || 'Could not cancel this order. Please try again.');
      // It may have been cancelled or shipped meanwhile: show what is true now.
      void queryClient.invalidateQueries({ queryKey: ['order', o.id] });
    } finally {
      setCancelling(false);
    }
  };

  /**
   * Put the whole unpaid order back in the cart, each line at its own quantity and
   * exact option. The cart prices every line from the live catalogue; a line the
   * server refuses (gone, out of stock) is reported and the rest still go in.
   */
  const refillCart = async () => {
    if (refilling) return;
    setRefilling(true);
    let added = 0;
    let failed = 0;
    try {
      for (const line of refillLines(o)) {
        try {
          await addItem(line.productId, line.quantity, line.variantId);
          added += 1;
        } catch {
          failed += 1;
        }
      }
    } finally {
      setRefilling(false);
    }
    const result = refillResultText(added, failed);
    if (result.tone === 'error') haptic.error();
    else haptic.success();
    toast.show({ message: result.message, tone: result.tone === 'info' ? 'success' : result.tone });
    if (added > 0) router.push('/(tabs)/cart');
  };

  const confirmDelete = () => {
    if (deleting) return;
    Alert.alert('Delete this order?', 'It will be removed from My orders. This cannot be undone.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteOrder(o.id);
            haptic.success();
            toast.show({ message: 'Order deleted', tone: 'success' });
            queryClient.invalidateQueries({ queryKey: ['orders'] });
            queryClient.removeQueries({ queryKey: ['order', o.id] });
            goBack(router);
          } catch (err) {
            haptic.error();
            toast.show({ message: (err as Error)?.message || 'Could not delete this order. Please try again.', tone: 'error' });
            setDeleting(false);
          }
        },
      },
    ]);
  };

  const confirming = confirmingSince !== null && awaitingConfirmation(o);
  const payable = canPayNow(o);
  // What cancelling would do now: the whole order, only what has not shipped, or nothing.
  const scope = cancelScope(o);
  const units = remainingCancellableUnits(o);
  const unitsText = `${units} ${units === 1 ? 'item' : 'items'}`;

  // Offer a return only once the returns list has loaded, so a line that is already
  // in a return is never offered for a moment and then withdrawn. The server re-checks.
  const canReturn = statusAllowsReturn(o) && !returns.isPending && !returns.error && returnableLines(o, returns.data ?? [], now).length > 0;

  const { status, tone } = orderStatus(o.status);
  const when = o.placedAt
    ? new Date(o.placedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={s.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={order.isRefetching} onRefresh={() => { order.refetch(); if (returnsWanted) returns.refetch(); queryClient.invalidateQueries({ queryKey: ['order', o.id, 'parcels'] }); }} tintColor={colors.green} colors={[colors.green]} />
      }
    >
      <Stack.Screen options={{ title: `Order ${o.code}` }} />

      {o.moment ? <OrderMoment orderId={o.id} moment={o.moment} shipped={o.shipped} /> : null}

      <View style={s.card}>
        <View style={s.headRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.code}>{o.code}</Text>
            {when ? <Text style={s.muted}>Placed {when}</Text> : null}
          </View>
          <View style={[s.pill, { backgroundColor: tone.bg }]}>
            <View style={[s.pillDot, { backgroundColor: tone.fg }]} />
            <Text style={[s.pillText, { color: tone.fg }]}>{status.label}</Text>
          </View>
        </View>

        <OrderTracker status={o.status} progress={o.progress} headline={!o.moment} />
        <ShipsFrom
          info={o.shipsFrom}
          itemNames={Object.fromEntries(o.items.filter((i) => i.itemId).map((i) => [i.itemId as string, i.name]))}
        />

        {o.items.map((item, i) => (
          <View key={`${item.name}-${i}`} style={[s.line, i > 0 && s.lineDivider]}>
            <Photo uri={item.image} style={s.thumb} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.itemName} numberOfLines={2}>{item.name}</Text>
              <Text style={s.muted}>Qty {item.quantity} · {inr(item.price)} each</Text>
              {reviewsOn && canReviewLine(o, item) ? (
                <Pressable
                  onPress={() => setReviewing(item)}
                  style={({ pressed }) => [s.buyAgain, pressed && { opacity: 0.6 }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Write a review of ${item.name}`}
                >
                  <Ionicons name="star-outline" size={14} color={colors.green} />
                  <Text style={s.buyAgainText}>Write a review</Text>
                </Pressable>
              ) : null}
              {item.productId ? (
                <Pressable
                  onPress={() => buyAgain(item, i)}
                  disabled={adding !== null}
                  style={({ pressed }) => [s.buyAgain, pressed && { opacity: 0.6 }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Buy ${item.name} again`}
                >
                  {adding === i ? <StripeLoader size="sm" /> : <Ionicons name="cart-outline" size={14} color={colors.green} />}
                  <Text style={s.buyAgainText}>Buy again</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))}

        <View style={s.totalRow}>
          <Text style={s.totalLabel}>Payment</Text>
          <Text style={s.itemName}>{paymentLabel(o.paymentStatus)}</Text>
        </View>
      </View>

      {confirming ? (
        <View style={[s.card, s.banner]} accessibilityLiveRegion="polite">
          <StripeLoader size="sm" />
          <Text style={[s.muted, { flex: 1 }]}>Payment received — we’re confirming your order. This updates by itself.</Text>
        </View>
      ) : null}

      {payable && !confirming ? (
        <View style={s.card}>
          <Text style={s.itemName}>Complete your payment</Text>
          <Text style={s.muted}>
            This order is waiting for payment of {inr(o.total)}. It is reserved for a short time, then it expires.
          </Text>
          {!!payment.error && <Text style={s.sheetError} accessibilityLiveRegion="polite">{payment.error}</Text>}
          <PremiumButton
            label={payment.busy ? 'Please wait…' : payment.unconfirmed ? 'Confirm my payment' : 'Pay now'}
            icon="lock-closed"
            variant="green"
            loading={payment.busy}
            onPress={payment.pay}
            full
          />
        </View>
      ) : !!payment.error && !confirming ? (
        <View style={s.card}>
          <Text style={s.sheetError} accessibilityLiveRegion="polite">{payment.error}</Text>
        </View>
      ) : null}

      {canRefillCart(o) ? (
        <View style={s.card}>
          <Text style={s.itemName}>This order was never paid</Text>
          <Text style={s.muted}>Its checkout has closed. Put the items back in your cart to order them again at today’s price.</Text>
          <PremiumButton label="Put all items back in cart" icon="cart-outline" variant="green" loading={refilling} onPress={refillCart} full />
        </View>
      ) : null}

      <RefundInfoCard refund={o.money.refund} />

      <PriceBreakdown orderId={o.id} m={o.money} />

      <BilledToCard buyer={o.buyer} />

      <DeliveryAddressCard address={o.shippingAddress} />

      <ParcelTracking order={o} />

      <ServiceRatingCard orderId={o.id} status={o.status} />

      {scope !== 'none' ? (
        <View style={s.card}>
          <Text style={s.itemName}>Changed your mind?</Text>
          <Text style={s.muted}>
            {scope === 'partial'
              ? `Part of this order has already shipped. You can still cancel the ${unitsText} that ${units === 1 ? 'has' : 'have'} not left yet.`
              : 'You can cancel this order until it ships.'}
          </Text>
          <PremiumButton
            label={scope === 'partial' ? 'Cancel remaining items' : 'Cancel order'}
            icon="close-circle-outline"
            variant="outline"
            onPress={() => { setCancelError(''); setCancelOpen(true); }}
            full
          />
        </View>
      ) : o.status.toLowerCase() === 'shipped' && !canReturn ? (
        <View style={s.card}>
          <Text style={s.muted}>Every item on this order has shipped, so it can’t be cancelled. Once it arrives you can ask for a return.</Text>
        </View>
      ) : null}

      <OrderReturns
        returns={returns.data ?? []}
        itemName={(itemId, productId) =>
          (o.items.find((i) => i.itemId && i.itemId === itemId) ?? o.items.find((i) => i.productId && i.productId === productId))?.name ?? 'Item'}
      />

      {canReturn ? (
        <View style={s.card}>
          <Text style={s.itemName}>Something not right?</Text>
          <Text style={s.muted}>
            You can ask for a return within {RETURN_WINDOW_DAYS_OURS} days of delivery. Keep your unboxing video ready.
          </Text>
          <PremiumButton label="Return items" icon="repeat-outline" variant="outline" onPress={() => router.push(`/return/${o.id}` as Href)} full />
        </View>
      ) : null}

      {/* The real GST invoice, made by Accounts after dispatch. */}
      {o.gstInvoice ? (
        <View style={s.card}>
          <Text style={s.itemName}>GST invoice {o.gstInvoice.number}</Text>
          <PremiumButton label="Download GST invoice" icon="download-outline" variant="outline" loading={opening} onPress={openInvoice} full />
        </View>
      ) : null}
      <OrderTimeline rows={o.history} />

      <View style={s.card}>
        <Text style={s.itemName}>Need help with this order?</Text>
        <PremiumButton
          label="Send us a message"
          icon="help-circle-outline"
          variant="outline"
          onPress={() => router.push({ pathname: '/support/new', params: { orderId: o.id, subject: `Assistance with Order ${o.code}` } })}
          full
        />
      </View>

      {canDeleteOrder(o.status) ? (
        <View style={s.card}>
          <Text style={s.muted}>This order was cancelled. You can remove it from My orders.</Text>
          <PremiumButton label="Delete order" icon="trash-outline" variant="outline" loading={deleting} onPress={confirmDelete} full />
        </View>
      ) : null}

      {payment.sheet}
      <WriteReviewSheet
        productId={reviewing?.productId ?? ''}
        productName={reviewing?.name ?? ''}
        visible={!!reviewing?.productId}
        onClose={() => setReviewing(null)}
      />
      <Sheet
        visible={cancelOpen}
        onClose={() => { if (!cancelling) setCancelOpen(false); }}
        title={scope === 'partial' ? 'Cancel remaining items' : `Cancel order ${o.code}`}
        footer={
          <PremiumButton label={cancelling ? 'Cancelling…' : scope === 'partial' ? 'Cancel remaining items' : 'Cancel this order'} onPress={submitCancel} loading={cancelling} disabled={!reason || scope === 'none'} full />
        }
      >
        <Text style={s.sheetLead}>
          {scope === 'partial'
            ? `This cancels the ${unitsText} that ${units === 1 ? 'has' : 'have'} not shipped yet. It cannot be undone. Anything already on its way will still be delivered.${o.paymentStatus === 'paid' ? ' We refund the price of the cancelled items to the way you paid.' : ''}`
            : o.paymentStatus === 'paid'
            ? 'This cancels the whole order. Your payment is refunded to the way you paid.'
            : 'This cancels the whole order. Nothing has been charged.'}
        </Text>
        <Text style={s.sheetLabel}>Why are you cancelling?</Text>
        {CANCEL_REASONS.map((r) => {
          const on = reason === r.value;
          return (
            <Pressable
              key={r.value}
              onPress={() => { setReason(r.value); setCancelError(''); }}
              style={[s.reason, on && s.reasonOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
            >
              <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.green : colors.muted} />
              <Text style={s.reasonText}>{r.label}</Text>
            </Pressable>
          );
        })}
        <Text style={s.sheetLabel}>Anything else? (optional)</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          style={s.notes}
          placeholder="Tell us more"
          placeholderTextColor={colors.muted}
          selectionColor={colors.green}
          multiline
          maxLength={CANCEL_NOTES_MAX}
          accessibilityLabel="Notes about the cancellation"
        />
        {!!cancelError && <Text style={s.sheetError} accessibilityLiveRegion="polite">{cancelError}</Text>}
      </Sheet>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  sceneSkeleton: { margin: spacing.lg, aspectRatio: 16 / 9, borderRadius: radius.lg, backgroundColor: colors.line },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  code: { ...type.h3 },
  muted: { ...type.caption, color: colors.muted },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: font.semibold, fontSize: fs(11.5) },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingTop: spacing.md },
  lineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  thumb: { width: 52, height: 52, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  itemName: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing.md,
  },
  totalLabel: { ...type.h3 },
  total: { fontFamily: font.heading, fontSize: fs(17), color: colors.ink },
  buyAgain: {
    flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', marginTop: 4,
    paddingHorizontal: spacing.md, minHeight: 32, borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.greenSoft, backgroundColor: colors.greenFaint,
  },
  banner: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.goldSoft },
  buyAgainText: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.green },
  sheetLead: { ...type.small, color: colors.ink2, marginBottom: spacing.md },
  sheetLabel: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink, marginTop: spacing.md, marginBottom: spacing.sm },
  reason: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.md,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, marginBottom: spacing.sm,
  },
  reasonOn: { borderColor: colors.green, backgroundColor: colors.greenFaint },
  reasonText: { flex: 1, fontFamily: font.medium, fontSize: fs(14), color: colors.ink },
  notes: {
    minHeight: 76, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    padding: spacing.md, fontFamily: font.regular, fontSize: fs(14), color: colors.ink, textAlignVertical: 'top',
  },
  sheetError: { fontFamily: font.medium, fontSize: fs(13), lineHeight: fs(19), color: colors.red, marginTop: spacing.md },
});
