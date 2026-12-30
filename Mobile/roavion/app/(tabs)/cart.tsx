/**
 * Cart — the same server-side cart as the website, so a basket started on the
 * phone can be finished on a laptop.
 *
 * Every amount shown here comes from the server. The app never adds up a total
 * itself, which is what keeps the price on screen and the price charged the same.
 */
import { useCallback, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { BrandHeader } from '../../src/components/AppHeader';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Photo } from '../../src/components/ui';
import { elevation, colors, font, inr, radius, spacing, type, fs } from '../../src/theme';
import { ApiError } from '../../src/api/client';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, PressScale } from '../../src/ui';
import { useApp } from '../../src/store';
import { CartDelivery } from '../../src/checkout/CartDelivery';
import { useDeliveryFees } from '../../src/product/useProductExtras';
import { useFeature } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

export default function CartScreen() {
  const reelsOn = useFeature('reels');
  const router = useRouter();
  const { cart, cartBusy, cartError, cartNotes, dismissCartNotes, refreshCart, setQuantity, removeItem, clearCart, customer } = useApp();
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const deliveryFees = useDeliveryFees();

  const retry = async () => {
    setRetrying(true);
    await refreshCart();
    setRetrying(false);
  };

  /**
   * Quantity / remove go through the server; if one fails (offline, item gone)
   * say so instead of letting the tap silently do nothing.
   */
  const write = (action: () => Promise<void>) =>
    action().catch((err: unknown) =>
      Alert.alert('Cart not updated', err instanceof ApiError ? err.message : 'Please check your connection and try again.'),
    );

  // Someone may have changed the cart on the website since this tab last loaded.
  useFocusEffect(
    useCallback(() => {
      refreshCart();
    }, [refreshCart]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshCart();
    setRefreshing(false);
  };

  const confirmRemove = (productId: string, name: string, variantId: string | null) =>
    Alert.alert('Remove item', `Remove "${name}" from your cart?`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => write(() => removeItem(productId, variantId)) },
    ]);

  const confirmClear = () =>
    Alert.alert('Clear cart', 'Clear all items from cart?', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Clear cart', style: 'destructive', onPress: () => write(clearCart) },
    ]);

  const soldOut = cart.items.some((i) => i.stock === 'out');

  // Premium green band with the title (owner's mockup, 2026-12-11).
  const header = (
    <BrandHeader
      title="Cart"
      subtitle={cart.items.length > 0 ? `${cart.totalItems} ${cart.totalItems === 1 ? 'item' : 'items'}` : undefined}
    />
  );

  /** The server took these out (no longer sold). Said once, until tapped away. */
  const removedNote = cartNotes.length ? (
    <View style={s.stale} accessibilityLiveRegion="polite">
      <Ionicons name="information-circle-outline" size={18} color={colors.ink2} />
      <View style={{ flex: 1, gap: 2 }}>
        {cartNotes.map((n) => <Text key={n.key} style={s.staleText}>{n.text}</Text>)}
      </View>
      <PressScale onPress={dismissCartNotes} hitSlop={12} haptic="selection" accessibilityLabel="Dismiss this message">
        <Text style={s.staleAction}>OK</Text>
      </PressScale>
    </View>
  ) : null;

  if (!cart.items.length) {
    return (
      <View style={s.screen}>
        {header}
        {removedNote}
        {customer === undefined ? (
          // Still restoring the session and cart on launch.
          <ListSkeleton rows={3} thumb={84} />
        ) : cartError ? (
          // Could not reach the server: don't claim the cart is empty.
          <ErrorState
            message="We couldn't load your cart. Check your connection and try again."
            onRetry={retry}
          />
        ) : (
          <EmptyState
            icon="bag-handle-outline"
            title="Your cart is empty"
            body="Browse parts and accessories for your car."
            action={{ label: 'Start shopping', onPress: () => router.push('/(tabs)/shop') }}
            secondary={reelsOn ? { label: 'Watch reels', onPress: () => router.push('/(tabs)/reels') } : undefined}
          />
        )}
      </View>
    );
  }

  return (
    <View style={s.screen}>
      {header}
      {removedNote}

      {cartError && (
        <PressScale onPress={retry} style={s.stale} accessibilityLabel="Couldn't refresh your cart. Tap to try again.">
          <Ionicons name="cloud-offline-outline" size={16} color={colors.ink2} />
          <Text style={s.staleText}>Showing your last saved cart. Prices are confirmed again at checkout.</Text>
          <Text style={s.staleAction}>{retrying ? '…' : 'Retry'}</Text>
        </PressScale>
      )}

      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: 220 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.green} colors={[colors.green]} />}
      >
        {/* One white card per item: photo, name, details, then quantity and line amount. */}
        <View style={s.list}>
          {cart.items.map((item) => (
            <View
              key={`${item.productId}-${item.variantId ?? 'base'}`}
              style={s.line}
            >
              <PressScale onPress={() => item.slug && router.push(`/product/${item.slug}`)} style={s.imageWrap} accessibilityLabel={`Open ${item.name}`}>
                <Photo uri={item.image} style={s.image} />
              </PressScale>

              <View style={s.lineBody}>
                <Text style={s.name} numberOfLines={2}>{item.name}</Text>
                <Text style={s.unit} numberOfLines={1}>
                  {item.variantLabel ? `${item.variantLabel} · ` : ''}
                  {inr(item.price)} each{item.lineTotal === null && item.quantity > 1 ? ` · Qty ${item.quantity}` : ''}
                  {item.stock === 'out' ? <Text style={s.outText}>  ·  Out of stock</Text> : null}
                  {item.stock === 'low' ? <Text style={s.lowText}>  ·  Only a few left</Text> : null}
                </Text>
                {item.priceNow !== null && (
                  <Text style={s.priceMoved}>This item is now {inr(item.priceNow)}. Checkout uses today&apos;s price.</Text>
                )}

                <View style={s.lineFoot}>
                <View style={s.stepper}>
                  <PressScale
                    onPress={() =>
                      item.quantity <= 1
                        ? confirmRemove(item.productId, item.name, item.variantId)
                        : write(() => setQuantity(item.productId, item.quantity - 1, item.variantId))
                    }
                    disabled={cartBusy}
                    hitSlop={8}
                    haptic="selection"
                    scaleTo={0.9}
                    style={s.stepBtn}
                    accessibilityLabel={item.quantity <= 1 ? `Remove ${item.name}` : 'Decrease quantity'}
                  >
                    <Ionicons name={item.quantity <= 1 ? 'trash-outline' : 'remove'} size={16} color={item.quantity <= 1 ? colors.red : colors.ink} />
                  </PressScale>
                  <Text style={s.qty}>{item.quantity}</Text>
                  <PressScale
                    onPress={() => write(() => setQuantity(item.productId, item.quantity + 1, item.variantId))}
                    disabled={cartBusy || item.stock === 'out'}
                    hitSlop={8}
                    haptic="selection"
                    scaleTo={0.9}
                    style={[s.stepBtn, (cartBusy || item.stock === 'out') && { opacity: 0.4 }]}
                    accessibilityLabel="Increase quantity"
                  >
                    <Ionicons name="add" size={16} color={colors.green} />
                  </PressScale>
                </View>
                <Text style={s.lineTotal}>{inr(item.lineTotal ?? item.price)}</Text>
                </View>
              </View>
            </View>
          ))}
        </View>

        <PressScale
          onPress={confirmClear}
          disabled={cartBusy}
          haptic="selection"
          hitSlop={8}
          style={[s.clear, cartBusy && { opacity: 0.4 }]}
          accessibilityRole="button"
          accessibilityLabel="Clear cart"
        >
          <Ionicons name="trash-outline" size={15} color={colors.red} />
          <Text style={s.clearText}>Clear cart</Text>
        </PressScale>

        <View style={s.note}>
          <Ionicons name="information-circle-outline" size={16} color={colors.green} />
          <Text style={s.noteText}>
            Prices and the subtotal come from our server, and are checked again at checkout.
          </Text>
        </View>

        {/* The server's delivery fee and total for a PIN code, as on the website's cart. */}
        <CartDelivery cart={cart} />

        <View style={s.trustRow}>
          {[
            { icon: 'lock-closed-outline' as const, text: 'Secure payment' },
            { icon: 'shield-checkmark-outline' as const, text: 'Genuine parts' },
            { icon: 'repeat-outline' as const, text: 'Easy returns' },
          ].map((t) => (
            <View key={t.text} style={s.trust}>
              <Ionicons name={t.icon} size={16} color={colors.green} />
              <Text style={s.trustText}>{t.text}</Text>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Sticky summary — the subtotal the server returned, never a local sum. */}
      <View style={s.bar}>
        <View style={s.barRow}>
          {/* The words give way, never the amount: the total must always be fully on screen. */}
          <View style={s.barWords}>
            <Text style={s.barLabel}>Subtotal</Text>
            <View style={s.barHintRow}>
              <Ionicons name="shield-checkmark-outline" size={12} color={colors.green} />
              <Text style={[s.barHint, { flexShrink: 1 }]}>
                Calculated by Autobacs · {deliveryFees.chargeAtCheckout ? 'delivery by PIN code' : 'no delivery fee'}
              </Text>
            </View>
          </View>
          <Text style={[s.barTotal, { flexShrink: 0 }]}>{inr(cart.totalPrice)}</Text>
        </View>
        {soldOut && (
          <View style={s.warnRow}>
            <Ionicons name="alert-circle" size={14} color={colors.red} />
            <Text style={s.warn}>Remove the out-of-stock item to continue.</Text>
          </View>
        )}
        <PremiumButton
          label={customer ? 'Proceed to checkout' : 'Sign in to checkout'}
          onPress={() => router.push(customer ? '/checkout' : '/login?next=/checkout')}
          disabled={soldOut || cartBusy}
          iconRight="arrow-forward"
          variant="green"
          full
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },

  list: { gap: spacing.md, marginBottom: spacing.lg },
  line: {
    flexDirection: 'row', gap: spacing.md, padding: spacing.md, alignItems: 'flex-start',
    backgroundColor: colors.card, borderRadius: radius.xl, ...elevation.card,
  },
  imageWrap: { width: 92, height: 92, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.well },
  image: { width: 92, height: 92 },
  lineBody: { flex: 1, gap: 2 },
  // The amount drops under the buttons on a narrow phone rather than being cut.
  lineFoot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.sm },
  name: { fontFamily: font.semibold, fontSize: fs(15), lineHeight: fs(20), color: colors.ink },
  unit: { ...type.small, color: colors.muted },
  priceMoved: { ...type.caption, color: colors.ink2, marginTop: 2 },
  outText: { color: colors.red, fontFamily: font.semibold },
  lowText: { color: colors.ink2, fontFamily: font.semibold },
  lineTotal: { fontFamily: font.extrabold, fontSize: fs(17), letterSpacing: -0.3, color: colors.price },
  stepper: {
    flexDirection: 'row', alignItems: 'center',
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, padding: 2,
  },
  stepBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  qty: { fontFamily: font.bold, fontSize: fs(14), color: colors.ink, minWidth: 28, textAlign: 'center' },

  clear: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 6, minHeight: 36, marginBottom: spacing.md },
  clearText: { fontFamily: font.semibold, fontSize: fs(13), color: colors.red },
  note: {
    flexDirection: 'row', gap: spacing.sm, alignItems: 'center', padding: spacing.md,
    backgroundColor: colors.greenFaint, borderRadius: radius.md,
  },
  noteText: { ...type.small, color: colors.ink2, flex: 1 },
  trustRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.lg, paddingHorizontal: spacing.xs },
  trust: { alignItems: 'center', gap: 4, flex: 1 },
  trustText: { ...type.tiny, color: colors.muted },

  bar: {
    position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, ...elevation.e3,
    padding: spacing.lg, gap: spacing.md,
  },
  barRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  barWords: { flex: 1, minWidth: 0 },
  barLabel: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  barHint: { ...type.caption, color: colors.muted },
  barHintRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
  stale: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.lg, marginTop: spacing.md,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md, backgroundColor: colors.goldSoft,
  },
  staleText: { ...type.caption, color: colors.ink2, flex: 1 },
  staleAction: { fontFamily: font.bold, fontSize: fs(13), color: colors.green },
  barTotal: { fontFamily: font.extrabold, fontSize: fs(23), letterSpacing: -0.4, color: colors.price },
  warnRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  warn: { fontFamily: font.medium, fontSize: fs(12), color: colors.red },
});
