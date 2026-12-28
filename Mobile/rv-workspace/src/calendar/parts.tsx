/** Small pieces the calendar screens share. */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { CATEGORIES, colourKeyOf, type CalendarCategory, type CalendarHistory, type Colour } from '../lib/calendar';
import { formatWhen } from '../lib/dates';
import { calendarColors, colors, font, radius, spacing } from '../theme';
import { Card, T } from '../ui';
import { Pressable, Text } from '../ui/selectable';

export const CALENDAR_KEY = ['calendar'] as const;
export const monthKey = (from: string, to: string) => [...CALENDAR_KEY, 'month', from, to] as const;
export const eventKey = (id: string) => [...CALENDAR_KEY, 'event', id] as const;
export const leadKey = (kind: string, id: string) => [...CALENDAR_KEY, 'lead', kind, id] as const;

export function Pill({ label, on, onPress, colour, role = 'radio' }: {
  label: string; on: boolean; onPress: () => void; colour?: Colour; role?: 'radio' | 'checkbox';
}) {
  const look = colour ? calendarColors[colour] : { main: colors.green, soft: colors.greenSoft, ink: colors.green };
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === 'radio' ? { selected: on } : { checked: on }}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1,
        borderColor: on ? look.main : colors.line, backgroundColor: on ? look.soft : colors.card,
      }}
    >
      {colour ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: on ? look.main : colors.line }} /> : null}
      <Text style={{ fontFamily: on ? font.bold : font.regular, fontSize: 13, color: on ? look.ink : colors.ink2 }}>{label}</Text>
    </Pressable>
  );
}

export const Wrap = ({ children, label }: { children: ReactNode; label?: string }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }} accessibilityLabel={label}>{children}</View>
);

export function Kind({ item }: { item: { category: CalendarCategory; colour?: Colour | null } }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: 12, height: 12, borderRadius: 4, backgroundColor: calendarColors[colourKeyOf(item)].main }} />
      <T kind="label">{CATEGORIES[item.category].one}</T>
    </View>
  );
}

export function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md }}>
      <T kind="small" style={{ width: 88 }}>{label}</T>
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <T>{children}</T> : children}</View>
    </View>
  );
}

const ACTIONS: Record<string, string> = { created: 'Added', edited: 'Changed', moved: 'Moved', done: 'Marked done', reopened: 'Opened again' };

export function History({ lines }: { lines: CalendarHistory[] }) {
  if (!lines.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">History</T>
      <Card style={{ gap: spacing.md }}>
        {lines.slice(0, 30).map((h, i) => (
          <View key={`${h.at}-${i}`} style={{ gap: 2 }}>
            <T kind="bodyBold">{h.label ?? ACTIONS[h.action ?? ''] ?? 'Update'}</T>
            {h.notes || h.note ? <T>{h.notes || h.note}</T> : null}
            <T kind="caption">{[h.who, formatWhen(h.at)].filter(Boolean).join(' · ')}</T>
          </View>
        ))}
      </Card>
    </View>
  );
}
