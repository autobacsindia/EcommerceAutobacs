/**
 * Small pieces of the website's buy box (components/products/redesign/BuyBox.tsx),
 * in the app's light look: the delivery estimate, the sale countdown, the festival
 * offer tag and the EMI explainer. Display only — none of them prices anything.
 */
import { useEffect, useState } from 'react';
import { LayoutAnimation, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { rupeesExact } from '../checkout/summary';
import { windowDates, windowDays, type DeliveryWindow } from './delivery';
import { totalSavingFromMrp, type FestivalOfferResult } from './festivalOffer';
import { countdownText, saleCountdown, showEmi } from './productRules';
import { Pressable, Text } from '../ui/selectable';

/** "Delivered by Wed 2 Dec – Sat 5 Dec" + "7–10 days · we keep you updated". */
export function DeliveryEstimateLine({ window: w }: { window: DeliveryWindow | null | undefined }) {
  // Read once per mount: the dates move only at midnight, and a re-render must not shift them.
  const [now] = useState(() => Date.now());
  // Reserve the line's height so nothing jumps when the estimate lands.
  return (
    <View style={s.delivery}>
      {w ? (
        <>
          <Ionicons name="car-outline" size={17} color={colors.green} style={{ marginTop: 1 }} />
          <View style={{ flex: 1 }}>
            <Text style={s.deliveryTitle} numberOfLines={1}>Delivered by {windowDates(w, now)}</Text>
            <Text style={s.deliverySub} numberOfLines={1}>
              {w.heavy ? `Heavy item · ${windowDays(w)}` : windowDays(w)} · we keep you updated
            </Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

/** "Sale ends in 2d 04h 11m 09s" — ticks every second, gone the moment the sale ends. */
export function SaleCountdown({ saleEndsAt }: { saleEndsAt: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  const left = saleCountdown(saleEndsAt, now);
  const running = left !== null;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!left) return null;
  return (
    <View style={s.countdown} accessibilityRole="timer" accessibilityLabel={`Sale ends in ${countdownText(left)}`}>
      <View style={s.countdownDot} />
      <Text style={s.countdownText}>
        Sale ends in <Text style={s.countdownTime}>{countdownText(left)}</Text>
      </Text>
    </View>
  );
}

/**
 * "🎄 Christmas offer −10% · Before Christmas ₹1,299 · You save ₹430". Exact rupees
 * (paise kept): a rounded-up saving is a promise the cart then breaks.
 */
export function FestivalTag({
  offer,
  label,
  mrp,
}: {
  offer: FestivalOfferResult | null;
  label: { icon: string; name: string; before: string };
  mrp?: number | null;
}) {
  if (!offer) return null;
  return (
    <View style={s.festival}>
      <View style={s.festivalChip}>
        <Text style={s.festivalChipText}>{label.icon} {label.name} −{offer.percent}%</Text>
      </View>
      <Text style={s.festivalText}>
        {label.before} <Text style={s.strike}>{rupeesExact(offer.basePrice)}</Text>
        {' · '}
        <Text style={s.festivalSave}>You save {rupeesExact(totalSavingFromMrp(offer, mrp))}</Text>
      </Text>
    </View>
  );
}

/**
 * EMI, as the website explains it. The website embeds Razorpay's widget for the
 * monthly figure; the app has no such widget, so it states only what is true
 * regardless — the plans are shown at checkout — and how EMI works. No rates.
 */
export function EmiInfo({ price }: { price: number | null | undefined }) {
  const [open, setOpen] = useState(false);
  if (!showEmi(price)) return null;
  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen((v) => !v);
  };
  return (
    <View style={s.emi}>
      <Pressable onPress={toggle} style={s.emiHead} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Ionicons name="card-outline" size={17} color={colors.green} />
        <View style={{ flex: 1 }}>
          <Text style={s.emiTitle}>EMI & pay-later options at checkout</Text>
          <Text style={s.emiSub}>How EMI works</Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
      </Pressable>
      {open && (
        <View style={s.emiBody}>
          <Text style={s.emiPara}>
            Your bank charges the full order amount to your card and converts it into monthly instalments.
            Autobacs India is paid once, in full — the instalment plan and the interest are between you and your bank.
          </Text>
          <Text style={s.emiPara}>Available banks, tenures and interest rates are set by the lenders and shown at checkout before you confirm.</Text>
          <Text style={s.emiPara}>
            If an order is refunded, your bank returns the principal only. Interest already billed, and any cancellation charge
            your bank applies for closing the plan early, are not refundable. Refunds take 5–7 business days and cannot be instant on EMI.
          </Text>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  delivery: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 40, marginTop: spacing.md },
  deliveryTitle: { fontFamily: font.semibold, fontSize: fs(13.5), color: colors.ink },
  deliverySub: { ...type.caption, color: colors.muted },

  countdown: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: 'flex-start', marginTop: spacing.md,
    paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.redSoft,
  },
  countdownDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.red },
  countdownText: { fontFamily: font.semibold, fontSize: fs(13), color: colors.red },
  countdownTime: { fontFamily: font.bold, fontVariant: ['tabular-nums'] },

  festival: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: spacing.sm },
  festivalChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.red },
  festivalChipText: { fontFamily: font.bold, fontSize: fs(12), color: colors.white },
  festivalText: { ...type.caption, color: colors.muted },
  strike: { textDecorationLine: 'line-through' },
  festivalSave: { fontFamily: font.semibold, color: colors.green },

  emi: { marginTop: spacing.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  emiHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  emiTitle: { fontFamily: font.semibold, fontSize: fs(13.5), color: colors.ink },
  emiSub: { ...type.caption, color: colors.green },
  emiBody: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
  emiPara: { ...type.caption, color: colors.ink2, lineHeight: fs(18) },
});
