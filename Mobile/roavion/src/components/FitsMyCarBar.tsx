/**
 * The "Only parts for my Hilux" switch above a product grid (Shop, department,
 * search). With no car saved it becomes "Add your car", which opens My vehicles.
 *
 * The switch only flips a filter; the SERVER does the filtering (the listing
 * sends vehicleMake/vehicleModel to /products), page by page. The app never
 * hides products from a page it already has.
 *
 * The same filter is also in the Filters sheet; both read `filters.fitsMyCar`,
 * so they always agree.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../store';
import { carName } from '../garage/fitment';
import { colors, elevation, font, radius, spacing, fs } from '../theme';
import { PressScale } from '../ui';
import { Text } from '../ui/selectable';

export default function FitsMyCarBar({ on, onToggle, style }: { on: boolean; onToggle: () => void; style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { garage } = useApp();

  if (!garage) {
    return (
      <PressScale
        onPress={() => router.push('/garage')}
        haptic="selection"
        scaleTo={0.98}
        style={[s.bar, style]}
        accessibilityRole="button"
        accessibilityLabel="Add your car to see parts that fit"
      >
        <View style={s.disc}><Ionicons name="car-sport" size={21} color={colors.white} /></View>
        <View style={s.textCol}>
          <Text style={s.title}>Add your car</Text>
          <Text style={s.sub} numberOfLines={1}>See which parts fit it perfectly</Text>
        </View>
        <View style={s.go}><Ionicons name="chevron-forward" size={17} color={colors.green} /></View>
      </PressScale>
    );
  }

  const name = carName(garage);
  return (
    <PressScale
      onPress={onToggle}
      haptic="selection"
      scaleTo={0.98}
      style={[s.bar, on && s.barOn, style]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`Only parts for my ${name}`}
    >
      <View style={[s.disc, on && s.discOn]}><Ionicons name="car-sport" size={21} color={colors.white} /></View>
      <Text style={[s.title, s.flex, on && s.titleOn]} numberOfLines={1}>
        Only parts for my {name}
      </Text>
      <View style={[s.switch, on && s.switchOn]}>
        <View style={[s.knob, on && s.knobOn]} />
      </View>
    </PressScale>
  );
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 68,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.card,
    backgroundColor: colors.greenSoft,
    ...elevation.e2,
  },
  barOn: { backgroundColor: colors.green, borderColor: colors.green },
  disc: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  discOn: { backgroundColor: colors.onDarkFaint },
  go: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  textCol: { flex: 1 },
  flex: { flex: 1 },
  title: { fontFamily: font.heading, fontSize: fs(15), color: colors.ink },
  titleOn: { color: colors.white },
  sub: { fontFamily: font.regular, fontSize: fs(12.5), color: colors.ink2, marginTop: 1 },

  switch: {
    width: 38,
    height: 22,
    borderRadius: 11,
    padding: 2,
    backgroundColor: colors.chrome,
    justifyContent: 'center',
  },
  switchOn: { backgroundColor: colors.greenOnDark },
  knob: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.card },
  knobOn: { alignSelf: 'flex-end' },
});
