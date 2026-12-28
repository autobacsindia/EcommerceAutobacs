/** The month (dots per day), the month picker, and one line of the chosen day's list. */
import { useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colourKeyOf, spokenLabel, whenOf, whoOf, type CalendarItem } from '../lib/calendar';
import { formatDay, formatMonth } from '../lib/dates';
import { calendarColors, colors, font, radius, spacing } from '../theme';
import { CHROME_FONT_SCALE, Row, T } from '../ui';
import { Pressable, Text } from '../ui/selectable';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOTS = 3;

export function MonthGrid({ days, month, today, items, picked, onPick, dim }: {
  days: string[]; month: string; today: string; items: Map<string, CalendarItem[]>; picked: string; onPick: (day: string) => void; dim: boolean;
}) {
  return (
    <View style={[styles.grid, dim && { opacity: 0.6 }]}>
      <View style={{ flexDirection: 'row' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {WEEKDAYS.map((w, i) => <Text key={i} style={styles.weekday} maxFontSizeMultiplier={CHROME_FONT_SCALE}>{w}</Text>)}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {days.map((d) => {
          const list = items.get(d) ?? [];
          const on = d === picked;
          const n = list.length;
          return (
            <Pressable key={d} onPress={() => onPick(d)} style={styles.cell} accessibilityRole="button" accessibilityState={{ selected: on }}
              accessibilityLabel={`${d === today ? 'Today, ' : ''}${formatDay(d)}, ${n === 0 ? 'nothing' : n === 1 ? '1 item' : `${n} items`}`}>
              <View style={[styles.day, on && { backgroundColor: colors.greenSoft }, d === today && { borderColor: colors.green }]}>
                <Text maxFontSizeMultiplier={CHROME_FONT_SCALE} style={{
                  fontFamily: on || d === today ? font.bold : font.regular, fontSize: 15,
                  color: on || d === today ? colors.green : d.startsWith(month) ? colors.ink : colors.muted, opacity: d.startsWith(month) ? 1 : 0.6,
                }}>{Number(d.slice(8))}</Text>
                <View style={styles.dots}>{list.slice(0, DOTS).map((i) => <View key={i.key} style={[styles.dot, { backgroundColor: calendarColors[colourKeyOf(i)].main }]} />)}</View>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ItemRow({ item, onPress }: { item: CalendarItem; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={spokenLabel(item)}
      style={({ pressed }) => [styles.item, { borderLeftColor: calendarColors[colourKeyOf(item)].main }, pressed && { opacity: 0.8 }]}>
      <View style={{ flex: 1 }}>
        <T kind="bodyBold" style={item.done ? { textDecorationLine: 'line-through', opacity: 0.6 } : undefined}>{item.title}</T>
        <T kind="small">
          {item.late && !item.done ? <Text style={{ fontFamily: font.bold, color: colors.bad }}>Late · </Text> : null}
          {`${whenOf(item)} · ${whoOf(item)}`}
        </T>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

const Arrow = ({ name, label, onPress }: { name: 'chevron-back' | 'chevron-forward'; label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label} style={styles.arrow}><Ionicons name={name} size={22} color={colors.ink} /></Pressable>
);
export { Arrow };

export function MonthPicker({ month, onPick }: { month: string; onPick: (month: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  return (
    <>
      <Pressable onPress={() => { setYear(Number(month.slice(0, 4))); setOpen(true); }} accessibilityRole="button" accessibilityLabel={`${formatMonth(month)}. Pick a month`}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 44 }}>
        <T kind="h2">{formatMonth(month)}</T><Ionicons name="chevron-down" size={16} color={colors.ink} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(false)} accessibilityLabel="Close">
          <Pressable style={styles.picker} accessible={false}>
            <Row><Arrow name="chevron-back" label="Previous year" onPress={() => setYear(year - 1)} /><T kind="h2">{String(year)}</T><Arrow name="chevron-forward" label="Next year" onPress={() => setYear(year + 1)} /></Row>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {MONTHS.map((m, i) => {
                const value = `${year}-${String(i + 1).padStart(2, '0')}`;
                const on = value === month;
                return (
                  <Pressable key={m} onPress={() => { onPick(value); setOpen(false); }} accessibilityRole="button" accessibilityLabel={formatMonth(value)} accessibilityState={{ selected: on }}
                    style={{ width: '33.33%', minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: on ? colors.greenSoft : 'transparent' }}>
                    <T kind={on ? 'bodyBold' : 'body'}>{m}</T>
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  grid: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.sm },
  weekday: { width: `${100 / 7}%`, textAlign: 'center', fontFamily: font.medium, fontSize: 12, color: colors.muted, paddingVertical: 4 },
  cell: { width: `${100 / 7}%`, height: 50, padding: 1 },
  day: { flex: 1, borderRadius: radius.sm, borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center', gap: 3 },
  dots: { flexDirection: 'row', gap: 3, height: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, borderLeftWidth: 5, padding: spacing.md },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  scrim: { flex: 1, backgroundColor: 'rgba(15,17,17,0.35)', justifyContent: 'center', padding: spacing.xl },
  picker: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
});
