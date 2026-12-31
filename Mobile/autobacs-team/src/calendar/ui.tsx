/** Small pieces the calendar screens share. */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, radius, spacing } from '../theme';
import { CHROME_FONT_SCALE, haptic, T, type IconName } from '../ui';
import { detailText, isWaiting, lookOf, type FeedItem } from './model';
import { Pressable, Text } from '../ui/selectable';

/** The coloured square with a type's icon: white on the type's own colour, the same in both themes. */
export function Tile({ main, icon, size = 32 }: { main: string; icon: IconName; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radius.sm, backgroundColor: main, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size * 0.55} color={colors.white} />
    </View>
  );
}

/** `day` = said first, where the list is not under a date. */
export function ItemRow({ item, day, last, onPress }: { item: FeedItem; day?: string; last?: boolean; onPress: () => void }) {
  const look = lookOf(item);
  const detail = [day, detailText(item)].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => { haptic.light(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={[look.one, item.title, detail].filter(Boolean).join(', ')}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 10, minHeight: 52, opacity: pressed ? 0.6 : 1,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line,
      })}
    >
      <Tile main={look.main} icon={look.icon} />
      <View style={{ flex: 1 }}>
        <T kind="bodyBold" numberOfLines={2} style={item.kind === 'company' && item.reply === 'no' ? { textDecorationLine: 'line-through', opacity: 0.6 } : undefined}>{item.title}</T>
        {detail ? <T kind="small" numberOfLines={2} style={isWaiting(item) ? { color: colors.green } : undefined}>{detail}</T> : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

/** A choice in a wrapping row; `box` = several may be on. */
export function Pick({ label, on, onPress, icon, tint, box, disabled }: { label: string; on: boolean; onPress: () => void; icon?: IconName; tint?: string; box?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={() => { haptic.light(); onPress(); }}
      disabled={disabled}
      accessibilityRole={box ? 'checkbox' : 'radio'}
      accessibilityState={{ ...(box ? { checked: on } : { selected: on }), disabled: !!disabled }}
      accessibilityLabel={label}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1,
        borderColor: on ? tint ?? colors.green : colors.line, backgroundColor: on ? tint ?? colors.greenSoft : colors.card,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {icon ? <Ionicons name={icon} size={14} color={on && tint ? colors.white : colors.muted} /> : box ? <Ionicons name={on ? 'checkmark' : 'add'} size={14} color={on ? colors.green : colors.muted} /> : null}
      <Text maxFontSizeMultiplier={CHROME_FONT_SCALE} style={{ fontFamily: on ? font.bold : font.medium, fontSize: 13, color: on ? (tint ? colors.white : colors.green) : colors.ink2 }}>{label}</Text>
    </Pressable>
  );
}
export const Picks = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{children}</View>;

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      <T kind="small">{label}</T>
      <T>{children}</T>
    </View>
  );
}
export function Note({ tone = 'warn', children }: { tone?: 'warn' | 'bad' | 'info'; children: ReactNode }) {
  const [bg, fg] = { warn: [colors.warnSoft, colors.warn], bad: [colors.badSoft, colors.bad], info: [colors.greenSoft, colors.green] }[tone];
  return (
    <View accessibilityRole={tone === 'bad' ? 'alert' : undefined} accessibilityLiveRegion="polite" style={{ backgroundColor: bg, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm }}>
      {typeof children === 'string' ? <T kind="small" style={{ color: fg }}>{children}</T> : children}
    </View>
  );
}
