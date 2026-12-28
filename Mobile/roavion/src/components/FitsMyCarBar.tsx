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
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../store';
import { carName } from '../garage/fitment';
import { colors, font, radius, spacing, fs } from '../theme';
import { PressScale } from '../ui';
import { Text } from '../ui/selectable';

export default function FitsMyCarBar({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const router = useRouter();
  const { garage } = useApp();

  if (!garage) {
    return (
      <PressScale
        onPress={() => router.push('/garage')}
        haptic="selection"
        scaleTo={0.98}
        style={[s.bar, s.addBar]}
        accessibilityRole="button"
        accessibilityLabel="Add your car to see parts that fit"
      >
        <Ionicons name="car-sport-outline" size={18} color={colors.green} />
        <View style={s.textCol}>
          <Text style={s.title}>Add your car</Text>
          <Text style={s.sub} numberOfLines={1}>See which parts fit it</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.green} />
      </PressScale>
    );
  }

  const name = carName(garage);
  return (
    <PressScale
      onPress={onToggle}
      haptic="selection"
      scaleTo={0.98}
      style={[s.bar, on && s.barOn]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`Only parts for my ${name}`}
    >
      <Ionicons name="car-sport" size={18} color={on ? colors.white : colors.green} />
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
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.greenSoft,
    backgroundColor: colors.greenFaint,
  },
  barOn: { backgroundColor: colors.green, borderColor: colors.green },
  addBar: { borderStyle: 'dashed' },
  textCol: { flex: 1 },
  flex: { flex: 1 },
  title: { fontFamily: font.bold, fontSize: fs(14), color: colors.ink },
  titleOn: { color: colors.white },
  sub: { fontFamily: font.regular, fontSize: fs(12), color: colors.muted },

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
