/**
 * Product page blocks the website has and the app did not: "Why choose", the list
 * of cars a part is listed for, "Consult a specialist", and the quantity buttons.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { Product } from '../api/catalogue';
import { colors, font, fs, radius, spacing, type } from '../theme';
import { Overline, PremiumButton, PressScale } from '../ui';
import { Pressable, Text } from '../ui/selectable';
import { MAX_QTY, stepQty, titledItem } from './details';

export function WhyChoose({ product }: { product: Product }) {
  if (!product.whyChoose.length) return null;
  return (
    <View style={s.block}>
      <Overline>Why choose</Overline>
      <Text style={[type.h2, { marginTop: 4 }]}>Why {product.name}?</Text>
      <View style={s.card}>
        {product.whyChoose.map((item, i) => {
          const { title, text } = titledItem(item);
          return (
            <View key={i} style={[s.row, i < product.whyChoose.length - 1 && s.line]}>
              <Text style={s.number}>{i + 1}</Text>
              <View style={{ flex: 1 }}>
                {!!title && <Text style={s.itemTitle}>{title}</Text>}
                {!!text && <Text style={type.body}>{text}</Text>}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** Cars shown before "Show all". */
const FIRST_CARS = 6;

/** Every car the part is listed for. Nothing listed shows nothing: it does not mean "fits every car". */
export function VehicleCompatibility({ product }: { product: Product }) {
  const router = useRouter();
  const [all, setAll] = useState(false);
  if (!product.fits.length) return null;
  const shown = all ? product.fits : product.fits.slice(0, FIRST_CARS);
  return (
    <View style={s.block}>
      <Overline>Fitment</Overline>
      <Text style={[type.h2, { marginTop: 4 }]}>Vehicle Compatibility</Text>
      <View style={s.card}>
        {shown.map((v, i) => {
          const name = `${v.make} ${v.model}`.trim();
          return (
            <PressScale
              key={v.id || name}
              onPress={() => router.push({ pathname: '/search', params: { vehicleMake: v.make, ...(v.model ? { vehicleModel: v.model } : {}) } })}
              haptic="selection"
              scaleTo={0.99}
              style={[s.car, i < shown.length - 1 && s.line]}
              accessibilityRole="button"
              accessibilityLabel={`${name}${v.years ? `, model years ${v.years}` : ''}. Shop parts for this vehicle`}
            >
              <Ionicons name="checkmark-circle" size={18} color={colors.green} />
              <View style={{ flex: 1 }}>
                <Text style={s.itemTitle}>{name}</Text>
                {!!v.years && <Text style={s.muted}>Model years: {v.years}</Text>}
              </View>
              <Text style={s.link}>Shop parts</Text>
            </PressScale>
          );
        })}
      </View>
      {product.fits.length > FIRST_CARS && (
        <Pressable onPress={() => setAll((x) => !x)} hitSlop={8} style={s.more} accessibilityRole="button">
          <Text style={s.link}>{all ? 'Show less' : `Show all ${product.fits.length} vehicles`}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function ConsultBanner({ productName }: { productName: string }) {
  const router = useRouter();
  return (
    <View style={s.consult}>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Ionicons name="headset-outline" size={22} color={colors.green} />
        <View style={{ flex: 1 }}>
          <Overline>Not sure it fits?</Overline>
          <Text style={s.consultTitle}>Consult a specialist about your build</Text>
          <Text style={s.muted}>Tell us your vehicle and goals — our team will confirm the right fitment and options before you buy.</Text>
        </View>
      </View>
      <PremiumButton
        label="Consult a specialist"
        variant="green"
        onPress={() => router.push({ pathname: '/consultation', params: { product: productName } })}
        full
      />
    </View>
  );
}

export function QuantityStepper({ qty, onChange, disabled }: { qty: number; onChange: (qty: number) => void; disabled: boolean }) {
  const btn = (by: 1 | -1) => {
    const off = disabled || stepQty(qty, by) === qty;
    return (
      <PressScale
        onPress={() => onChange(stepQty(qty, by))}
        disabled={off}
        hitSlop={8}
        haptic="selection"
        scaleTo={0.9}
        style={[s.step, off && { opacity: 0.4 }]}
        accessibilityRole="button"
        accessibilityLabel={by > 0 ? 'Increase quantity' : 'Decrease quantity'}
      >
        <Ionicons name={by > 0 ? 'add' : 'remove'} size={18} color={colors.green} />
      </PressScale>
    );
  };
  return (
    <View style={s.qtyRow}>
      <Text style={s.itemTitle}>Quantity</Text>
      <View style={s.stepper}>
        {btn(-1)}
        <Text style={s.qty} accessibilityLiveRegion="polite" accessibilityLabel={`Quantity ${qty} of up to ${MAX_QTY}`}>{qty}</Text>
        {btn(1)}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  block: { marginTop: spacing.xl },
  card: {
    marginTop: spacing.md, backgroundColor: colors.card, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.line, paddingHorizontal: spacing.lg,
  },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingVertical: spacing.md },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  number: { fontFamily: font.bold, fontSize: fs(14), lineHeight: fs(22), color: colors.green, minWidth: 18 },
  itemTitle: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  muted: { ...type.small, color: colors.muted, marginTop: 2 },
  car: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 52, paddingVertical: spacing.sm },
  link: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  more: { alignSelf: 'flex-start', paddingVertical: spacing.sm, marginTop: spacing.xs },
  consult: {
    marginTop: spacing.xl, padding: spacing.lg, gap: spacing.lg, borderRadius: radius.lg,
    backgroundColor: colors.greenFaint, borderWidth: 1, borderColor: colors.greenSoft,
  },
  consultTitle: { fontFamily: font.bold, fontSize: fs(16), color: colors.ink, marginTop: 4 },
  qtyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.lg },
  stepper: {
    flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, borderWidth: 1,
    borderColor: colors.line, backgroundColor: colors.card, padding: 2,
  },
  step: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  qty: { fontFamily: font.bold, fontSize: fs(15), color: colors.ink, minWidth: 34, textAlign: 'center' },
});
