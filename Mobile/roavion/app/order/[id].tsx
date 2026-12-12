/**
 * One order: the order-update picture ("order moment") on top, then what was
 * bought and what it cost.
 *
 * Everything here is the server's: the picture's key (GET /orders/:id → `moment`),
 * the status, the payment state and the amounts (the order's own stored snapshot,
 * never recomputed). The app never moves an order forward on its own.
 */
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cancelOrder, fetchGstInvoiceLink, fetchOrder, type OrderLine } from '../../src/api/account';
import { fetchOrderReturns } from '../../src/api/returns';
import { RETURN_WINDOW_DAYS_OURS, returnStatusText, returnableLines, statusAllowsReturn } from '../../src/returns/rules';
import { CANCEL_NOTES_MAX, CANCEL_REASONS, canCancelOrder, cancelFormProblem, cancelResultText } from '../../src/orders/cancel';
import { Photo } from '../../src/components/ui';
import { OrderMoment } from '../../src/orders/OrderMoment';
import { OrderTracker } from '../../src/orders/OrderTracker';
import { ParcelTracking } from '../../src/orders/ParcelTracking';
import { orderStatus, paymentLabel } from '../../src/orders/orderStatus';
import { useApp } from '../../src/store';
import { colors, font, inr, radius, spacing, type, fs } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, Sheet, StripeLoader, haptic, useToast } from '../../src/ui';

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
  const order = useQuery({
    queryKey: ['order', id],
    queryFn: ({ signal }) => fetchOrder(id, signal),
    enabled: !!customer && !!id,
    // An order update should show the moment it's opened, not a minute later.
    staleTime: 0,
  });

  // Returns on this order: their status, and which units are already spoken for.
  // Asked only once something has been delivered.
  const returnsWanted = !!order.data && statusAllowsReturn(order.data);
  const returns = useQuery({
    queryKey: ['order-returns', id],
    queryFn: ({ signal }) => fetchOrderReturns(id, signal),
    enabled: !!customer && !!id && returnsWanted,
    staleTime: 0,
  });
  const [now] = useState(() => Date.now());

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

  if (order.error || !order.data) {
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
      toast.show({ message: cancelResultText(res), tone: 'success' });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['inbox'] });
      await order.refetch();
    } catch (err) {
      haptic.error();
      setCancelError((err as Error)?.message || 'Could not cancel this order. Please try again.');
      // It may have been cancelled or shipped meanwhile: show what is true now.
      order.refetch();
    } finally {
      setCancelling(false);
    }
  };

  // Offer a return only once the returns list has loaded, so a line that is already
  // in a return is never offered for a moment and then withdrawn. The server re-checks.
  const canReturn = returnsWanted && !returns.isPending && !returns.error && returnableLines(o, returns.data ?? [], now).length > 0;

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

        <OrderTracker status={o.status} />

        {o.items.map((item, i) => (
          <View key={`${item.name}-${i}`} style={[s.line, i > 0 && s.lineDivider]}>
            <Photo uri={item.image} style={s.thumb} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.itemName} numberOfLines={2}>{item.name}</Text>
              <Text style={s.muted}>Qty {item.quantity} · {inr(item.price)} each</Text>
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
          <Text style={s.totalLabel}>Total</Text>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.total}>{inr(o.total)}</Text>
            <Text style={s.muted}>{paymentLabel(o.paymentStatus)}</Text>
          </View>
        </View>
      </View>

      <ParcelTracking order={o} />

      {canCancelOrder(o.status) ? (
        <View style={s.card}>
          <Text style={s.itemName}>Changed your mind?</Text>
          <Text style={s.muted}>You can cancel this order until it ships.</Text>
          <PremiumButton
            label="Cancel order"
            icon="close-circle-outline"
            variant="outline"
            onPress={() => { setCancelError(''); setCancelOpen(true); }}
            full
          />
        </View>
      ) : null}

      {(returns.data ?? []).length > 0 ? (
        <View style={s.card}>
          <Text style={s.itemName}>Your return{(returns.data ?? []).length > 1 ? 's' : ''}</Text>
          {(returns.data ?? []).map((r) => (
            <View key={r.id} style={s.returnRow}>
              <Ionicons name="repeat-outline" size={16} color={colors.green} />
              <View style={{ flex: 1 }}>
                <Text style={s.returnText}>{returnStatusText(r.status)}</Text>
                {r.status === 'rejected' && r.rejectionReason ? <Text style={s.muted}>{r.rejectionReason}</Text> : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}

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
      <Sheet
        visible={cancelOpen}
        onClose={() => { if (!cancelling) setCancelOpen(false); }}
        title={`Cancel order ${o.code}`}
        footer={
          <PremiumButton label={cancelling ? 'Cancelling…' : 'Cancel this order'} onPress={submitCancel} loading={cancelling} disabled={!reason} full />
        }
      >
        <Text style={s.sheetLead}>
          {o.paymentStatus === 'paid'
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
  returnRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  returnText: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink },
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
