/** One month at a time, with arrows. `max` = the last month that can be chosen. */
import { Ionicons } from '@expo/vector-icons';
import { formatMonth, shiftMonth } from '../lib/dates';
import { colors } from '../theme';
import { Row, T } from '../ui';
import { Pressable } from '../ui/selectable';

export function MonthPicker({ value, onChange, max }: { value: string; onChange: (month: string) => void; max?: string }) {
  const atEnd = !!max && value >= max;
  return (
    <Row>
      <Pressable onPress={() => onChange(shiftMonth(value, -1))} accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={12}>
        <Ionicons name="chevron-back" size={22} color={colors.ink} />
      </Pressable>
      <T kind="h2">{formatMonth(value)}</T>
      <Pressable onPress={() => onChange(shiftMonth(value, 1))} disabled={atEnd} accessibilityRole="button" accessibilityLabel="Next month" hitSlop={12} style={{ opacity: atEnd ? 0.25 : 1 }}>
        <Ionicons name="chevron-forward" size={22} color={colors.ink} />
      </Pressable>
    </Row>
  );
}
