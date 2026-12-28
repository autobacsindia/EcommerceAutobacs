/**
 * Delivery on the cart, as on the website's cart: delivery fees depend on the PIN
 * code, so the shopper types one and sees the SERVER's fee and total for it
 * (POST /checkout/quote — the same quote checkout uses). The app adds nothing up.
 *
 * While the shop charges no delivery fee it just says so, with no PIN box.
 * The PIN is remembered for this app session only; checkout prices the order from
 * the shipping address's own PIN regardless.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Cart } from '../api/cart';
import { useDeliveryFees } from '../product/useProductExtras';
import { saleEventName } from '../product/festivalOffer';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { StripeLoader } from '../ui';
import { ShipsFrom } from '../orders/ShipsFrom';
import { isDeliveryPin, rupeesExact, summaryRows } from './summary';
import { useCheckoutQuote } from './useCheckoutQuote';
import { Text } from '../ui/selectable';

/** Kept across tab switches for this session (website: sessionStorage). */
let sessionPin = '';

export function CartDelivery({ cart }: { cart: Cart }) {
  const fees = useDeliveryFees();
  const [pin, setPinState] = useState(sessionPin);
  const setPin = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, 6);
    sessionPin = digits;
    setPinState(digits);
  };
  const ready = isDeliveryPin(pin);
  const priceable = cart.items.length > 0 && !cart.items.some((i) => i.stock === 'out');
  // No request until a full PIN is in: without one the server can only say "needs PIN".
  const quote = useCheckoutQuote({
    items: ready && priceable && fees.chargeAtCheckout ? cart.items : [],
    couponCode: cart.couponCode,
    useKarma: false,
    pin,
  });

  if (fees.known && !fees.chargeAtCheckout) {
    return (
      <View style={s.card}>
        <View style={s.row}>
          <Text style={s.label}>Delivery</Text>
          <Text style={s.free}>No delivery fee</Text>
        </View>
      </View>
    );
  }

  const q = ready && priceable ? quote.quote : null;
  const delivery = q ? summaryRows(q).find((r) => r.key === 'delivery') : undefined;

  return (
    <View style={s.card}>
      <Text style={s.title}>Delivery fees for your PIN code</Text>
      <View style={s.field}>
        <Ionicons name="location-outline" size={16} color={colors.green} />
        <TextInput
          value={pin}
          onChangeText={setPin}
          style={s.input}
          placeholder="6-digit PIN code"
          placeholderTextColor={colors.steel}
          selectionColor={colors.green}
          keyboardType="number-pad"
          textContentType="postalCode"
          autoComplete="postal-code"
          maxLength={6}
          accessibilityLabel="Delivery PIN code"
        />
      </View>
      {fees.offerLive ? (
        <Text style={s.offer}>{saleEventName(fees.offerCode)}: apply the offer at checkout for ₹0 delivery fees</Text>
      ) : null}

      {!ready ? (
        <Text style={s.hint}>Enter your PIN code to see the delivery fee and total. Checkout uses your address&apos;s PIN.</Text>
      ) : !priceable ? (
        <Text style={s.hint}>Remove the out-of-stock item to see the delivery fee.</Text>
      ) : !q ? (
        quote.error ? (
          <Text style={s.hint}>Could not work out delivery right now. It is shown at checkout.</Text>
        ) : (
          <View style={s.loading}><StripeLoader size="sm" label="Working it out" /></View>
        )
      ) : (
        <View style={[s.rows, quote.loading && { opacity: 0.5 }]}>
          {delivery ? (
            <View style={s.row}>
              <Text style={s.label}>Delivery</Text>
              <Text style={[s.value, delivery.tone === 'saving' && { color: colors.green }]}>
                {delivery.amount != null ? rupeesExact(delivery.amount) : delivery.note}
              </Text>
            </View>
          ) : null}
          <View style={s.row}>
            <Text style={s.totalLabel}>Total (incl. GST and delivery)</Text>
            <Text style={s.total}>{rupeesExact(q.totalAmount)}</Text>
          </View>
          <ShipsFrom info={q.shipsFrom} style={{ marginTop: spacing.xs }} />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    marginTop: spacing.md, padding: spacing.md, gap: spacing.sm, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.card,
  },
  title: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  field: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page, paddingHorizontal: spacing.md,
  },
  input: { flex: 1, fontFamily: font.regular, fontSize: fs(15), color: colors.ink, paddingVertical: spacing.sm },
  offer: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.red },
  hint: { ...type.caption, color: colors.muted },
  loading: { paddingVertical: spacing.sm, alignItems: 'flex-start' },
  rows: { gap: spacing.xs },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md },
  label: { ...type.small, color: colors.ink2 },
  value: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  free: { fontFamily: font.semibold, fontSize: fs(14), color: colors.green },
  totalLabel: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink, flexShrink: 1 },
  total: { fontFamily: font.heading, fontSize: fs(16), color: colors.ink },
});
