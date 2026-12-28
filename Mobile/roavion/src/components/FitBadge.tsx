/**
 * "Fits your Toyota Hilux" / "Not listed for your Toyota Hilux" on a product
 * card. Self-contained: give it the product's vehicle ids, it reads the saved
 * car itself. Rules live in src/garage/fitment.ts.
 *
 * With a car saved, the line's height is always reserved — even when there is
 * nothing to say — so cards in a grid row stay the same height. With no car
 * saved it renders nothing at all.
 */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fitLabel, fitStatus } from '../garage/fitment';
import { useCarFit } from '../garage/useCarFit';
import { colors, font, radius, fs } from '../theme';
import { Text } from '../ui/selectable';

const LINE_HEIGHT = 20;

function FitBadge({ vehicleIds }: { vehicleIds: string[] }) {
  const { car, carIds } = useCarFit();
  if (!car) return null;
  const status = fitStatus(vehicleIds, carIds);
  const label = fitLabel(status, car);
  if (!label) return <View style={s.line} />;
  const fits = status === 'fits';
  return (
    <View style={s.line}>
      <View style={[s.pill, fits ? s.pillFits : s.pillNot]} accessibilityLabel={label}>
        {/* Only the green badge gets an icon: the grey one needs the room at 375pt. */}
        {fits && <Ionicons name="checkmark-circle" size={12} color={colors.green} />}
        <Text style={[s.text, { color: fits ? colors.green : colors.muted }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}

export default memo(FitBadge);

const s = StyleSheet.create({
  line: { height: LINE_HEIGHT, flexDirection: 'row' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
    maxWidth: '100%',
  },
  pillFits: { backgroundColor: colors.greenSoft },
  pillNot: { backgroundColor: colors.page },
  text: { fontFamily: font.bold, fontSize: fs(10.5), letterSpacing: 0.1, flexShrink: 1 },
});
