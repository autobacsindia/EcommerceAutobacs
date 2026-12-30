/**
 * The money part of the checkout screen: promo code, Karma Points and the
 * server's price breakdown.
 *
 * None of these decide anything about money. The promo box hands the code to the
 * server (PUT /cart/coupon) and shows its answer; the points switch only says
 * "use my points"; the rows are the server's quote, shown as it came.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { fetchAvailableCoupons } from '../api/cart';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { StripeLoader, haptic, useToast } from '../ui';
import { useApp } from '../store';
import type { Karma } from '../api/loyalty';
import { ShipsFrom } from '../orders/ShipsFrom';
import { normaliseCoupon, rupeesExact, summaryRows, type CheckoutQuote } from './summary';
import { Pressable, Text } from '../ui/selectable';
import { pts } from '../account/karmaRules';

/** "Have a promo code?" Type a code, or remove the one on the cart. */
export function PromoBox({ serverError, note = null }: { serverError: string | null; /** Not an error: shown calmly under the code. */ note?: string | null }) {
  const { cart, applyCoupon, removeCoupon } = useApp();
  const toast = useToast();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const applied = cart.couponCode;

  // The codes the shop advertises (same list as the website cart). Tapping one
  // hands it to the server exactly like typing it.
  const offers = useQuery({
    queryKey: ['availableCoupons'],
    queryFn: ({ signal }) => fetchAvailableCoupons(signal),
    staleTime: 5 * 60_000,
  });

  const apply = async (typed?: string) => {
    const code = normaliseCoupon(typed ?? input);
    if (!code || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await applyCoupon(code);
      setInput('');
      // The server may save a code that takes nothing off this cart; say which.
      if (res.discountApplied) {
        haptic.success();
        toast.show({ message: `${code} applied`, tone: 'success' });
      } else {
        toast.show({ message: res.message || `${code} saved, but it gives no discount on this order` });
      }
    } catch (err) {
      haptic.error();
      setError((err as Error).message || 'Could not apply this code');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await removeCoupon();
    } catch (err) {
      setError((err as Error).message || 'Could not remove this code');
    } finally {
      setBusy(false);
    }
  };

  const shownError = error || (applied ? serverError : '') || '';

  return (
    <View style={s.block}>
      <Text style={s.blockTitle}>Have a promo code?</Text>
      {applied ? (
        <View style={s.applied}>
          <Ionicons name="pricetag" size={16} color={colors.green} />
          <Text style={s.appliedText} numberOfLines={1}>{applied} on this order</Text>
          <Pressable onPress={remove} disabled={busy} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove promo code ${applied}`}>
            {busy ? <StripeLoader size="sm" /> : <Text style={s.remove}>Remove</Text>}
          </Pressable>
        </View>
      ) : (
        <View style={s.promoRow}>
          <TextInput
            value={input}
            onChangeText={setInput}
            onSubmitEditing={() => apply()}
            style={s.promoInput}
            placeholder="Enter code"
            placeholderTextColor={colors.steel}
            selectionColor={colors.green}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={40}
            returnKeyType="done"
            accessibilityLabel="Promo code"
          />
          <Pressable
            onPress={() => apply()}
            disabled={!input.trim() || busy}
            style={[s.applyBtn, (!input.trim() || busy) && s.applyBtnOff]}
            accessibilityRole="button"
            accessibilityLabel="Apply promo code"
          >
            {busy ? <StripeLoader size="sm" /> : <Text style={s.applyText}>Apply</Text>}
          </Pressable>
        </View>
      )}
      {!applied && (offers.data?.length ?? 0) > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.offerRow}>
          {offers.data!.map((c) => (
            <Pressable
              key={c.code}
              onPress={() => apply(c.code)}
              disabled={busy}
              style={s.offerChip}
              accessibilityRole="button"
              accessibilityLabel={`Apply ${c.code}${c.description ? `: ${c.description}` : ''}`}
            >
              <Text style={s.offerCode}>{c.code}</Text>
              {!!c.description && <Text style={s.offerDesc} numberOfLines={2}>{c.description}</Text>}
            </Pressable>
          ))}
        </ScrollView>
      )}
      {!shownError && applied && !!note && <Text style={s.blockSub}>{note}</Text>}
      {!!shownError && <Text style={s.blockError} accessibilityLiveRegion="polite">{shownError}</Text>}
    </View>
  );
}

/** "Use my Karma Points": a switch. How many are used, and what they are worth, is the server's answer. */
export function KarmaBox({
  karma, maxRedeemable, used, discount, value, onChange,
}: {
  karma: Karma;
  /** The most this order can take (server). */
  maxRedeemable: number;
  /** Points the server applied in the quote on screen. */
  used: number;
  discount: number;
  value: boolean;
  onChange: (on: boolean) => void;
}) {
  const canUse = maxRedeemable > 0 && maxRedeemable >= karma.minRedeemPoints;
  return (
    <View style={s.block}>
      <View style={s.karmaRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.blockTitle}>Karma Points</Text>
          <Text style={s.blockSub}>
            You have {pts(karma.balance)}{karma.pointValue > 0 ? ` · 1 pt = ${rupeesExact(karma.pointValue)}` : ''}
          </Text>
        </View>
        <Switch
          value={value && canUse}
          onValueChange={(on) => { haptic.selection(); onChange(on); }}
          disabled={!canUse}
          trackColor={{ true: colors.green, false: colors.line }}
          thumbColor={colors.white}
          accessibilityLabel="Use my Karma Points on this order"
        />
      </View>
      <Text style={s.blockSub}>
        {!canUse
          ? `You need at least ${pts(karma.minRedeemPoints)}, and points can cover up to ${karma.redeemMaxPercent}% of an order.`
          : value && used > 0
            ? `Using ${pts(used)}, saving ${rupeesExact(discount)}.`
            : `Use up to ${pts(maxRedeemable)} on this order.`}
      </Text>
    </View>
  );
}

/** The server's breakdown, row by row, then the total. */
export function QuoteRows({ quote, loading }: { quote: CheckoutQuote; loading: boolean }) {
  return (
    <View style={[s.rows, loading && { opacity: 0.55 }]} accessibilityLabel="Price details">
      {summaryRows(quote).map((r) => (
        <View key={r.key} style={s.row}>
          <Text style={[s.rowLabel, r.tone === 'muted' && { color: colors.muted }]}>{r.label}</Text>
          <Text style={[s.rowValue, r.tone === 'saving' && { color: colors.green }, r.tone === 'muted' && { color: colors.muted }]}>
            {r.amount === null ? r.note : rupeesExact(r.amount)}
          </Text>
        </View>
      ))}
      <View style={s.totalRow}>
        <Text style={s.totalLabel}>Total to pay</Text>
        <Text style={s.totalValue}>{rupeesExact(quote.totalAmount)}</Text>
      </View>
      <ShipsFrom info={quote.shipsFrom} style={{ marginTop: spacing.sm }} />
    </View>
  );
}

const s = StyleSheet.create({
  block: { marginTop: spacing.lg, paddingTop: spacing.lg, borderTopWidth: 1, borderTopColor: colors.line, gap: spacing.sm },
  blockTitle: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  blockSub: { ...type.caption, color: colors.muted },
  blockError: { fontFamily: font.medium, fontSize: fs(12.5), lineHeight: fs(18), color: colors.red },

  promoRow: { flexDirection: 'row', gap: spacing.sm },
  offerRow: { gap: spacing.sm, paddingTop: spacing.xs },
  offerChip: {
    maxWidth: 220, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.md,
    borderWidth: 1, borderStyle: 'dashed', borderColor: colors.green, backgroundColor: colors.greenFaint,
  },
  offerCode: { fontFamily: font.bold, fontSize: fs(13), color: colors.green, letterSpacing: 0.5 },
  offerDesc: { ...type.caption, color: colors.ink2, marginTop: 2 },
  promoInput: {
    flex: 1, minWidth: 0, height: 46, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    paddingHorizontal: spacing.md, fontFamily: font.semibold, fontSize: fs(15), color: colors.ink,
  },
  applyBtn: {
    height: 46, minWidth: 84, flexShrink: 0, paddingHorizontal: spacing.lg, borderRadius: radius.md, backgroundColor: colors.green,
    alignItems: 'center', justifyContent: 'center',
  },
  applyBtnOff: { backgroundColor: colors.line },
  applyText: { fontFamily: font.bold, fontSize: fs(14), color: colors.white },
  applied: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 46, paddingHorizontal: spacing.md,
    borderRadius: radius.md, backgroundColor: colors.greenFaint, borderWidth: 1, borderColor: colors.greenSoft,
  },
  appliedText: { flex: 1, fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  remove: { fontFamily: font.semibold, fontSize: fs(13), color: colors.red },

  karmaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },

  rows: { marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.line, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md },
  rowLabel: { fontFamily: font.regular, fontSize: fs(13.5), color: colors.ink2, flexShrink: 1 },
  // Never shrinks: a long promo name used to push "−" and its amount onto two lines.
  rowValue: { fontFamily: font.semibold, fontSize: fs(13.5), color: colors.ink, flexShrink: 0, maxWidth: '60%', textAlign: 'right' },
  totalRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm,
    paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.line,
  },
  totalLabel: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  totalValue: { fontFamily: font.heading, fontSize: fs(18), color: colors.ink },
});
