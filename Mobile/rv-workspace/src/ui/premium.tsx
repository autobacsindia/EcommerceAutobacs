/**
 * The premium layer on top of ui/index.tsx — same tokens (theme.ts), same light
 * website look. Everything here is plain Views + Reanimated (no new native
 * module): a progress ring, avatars, a press-to-shrink pressable, filter chips,
 * a search bar, a floating add button and illustrated empty states.
 */
import { useEffect, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming, ZoomIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, font, radius, spacing } from '../theme';
import { CHROME_FONT_SCALE, T, type IconName } from './index';
import { haptic } from './haptics';

// ── progress ring ────────────────────────────────────────────────────────────

const TICKS = 36;

/**
 * A ring of ticks that fill clockwise (Apple-Activity / Linear style) — no SVG
 * needed. `value` 0..1. The middle shows `label` (e.g. "60%") and `caption`.
 */
export function ProgressRing({ value, size = 104, label, caption }: { value: number; size?: number; label: string; caption?: string }) {
  const filled = Math.round(Math.max(0, Math.min(1, value)) * TICKS);
  const tickW = Math.max(3, size * 0.035);
  const tickH = size * 0.12;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityLabel={`${label} ${caption ?? ''}`}>
      {Array.from({ length: TICKS }, (_, i) => (
        <Animated.View
          key={i}
          entering={ZoomIn.delay(i * 12).duration(220)}
          style={{
            position: 'absolute', width: tickW, height: tickH, borderRadius: tickW,
            backgroundColor: i < filled ? colors.green : colors.line,
            transform: [{ rotate: `${(360 / TICKS) * i}deg` }, { translateY: -(size / 2 - tickH / 2) }],
          }}
        />
      ))}
      <Text style={{ fontFamily: font.extrabold, fontSize: size * 0.22, color: colors.ink }} maxFontSizeMultiplier={1.2}>{label}</Text>
      {caption ? <Text style={{ fontFamily: font.medium, fontSize: 11, color: colors.muted }} maxFontSizeMultiplier={1.2}>{caption}</Text> : null}
    </View>
  );
}

/** A thin bar (checklist steps, job progress). */
export function ProgressBar({ value, tone = 'ok' }: { value: number; tone?: 'ok' | 'warn' }) {
  const w = useSharedValue(0);
  useEffect(() => { w.value = withTiming(Math.max(0, Math.min(1, value)), { duration: 450 }); }, [value, w]);
  const style = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={styles.barTrack}>
      <Animated.View style={[styles.barFill, { backgroundColor: tone === 'ok' ? colors.green : colors.warn }, style]} />
    </View>
  );
}

// ── people ───────────────────────────────────────────────────────────────────

const AVATAR_TONES = [
  { bg: colors.greenSoft, fg: colors.green },
  { bg: colors.infoSoft, fg: colors.info },
  { bg: colors.warnSoft, fg: colors.warn },
  { bg: '#efe9fb', fg: '#5b3fa3' },
];

export const initialsOf = (name: string) => name.split(/\s+/).filter((p) => /^[A-Za-z0-9]/.test(p)).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

export function Avatar({ name, size = 26, ring }: { name: string; size?: number; ring?: boolean }) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const t = AVATAR_TONES[h % AVATAR_TONES.length];
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center',
        ...(ring ? { borderWidth: 2, borderColor: colors.card } : null),
      }}
      accessibilityLabel={name}
    >
      <Text style={{ fontFamily: font.bold, fontSize: size * 0.4, color: t.fg }} maxFontSizeMultiplier={1}>{initialsOf(name) || '•'}</Text>
    </View>
  );
}

/** Overlapping avatars, "+2" when there are more. */
export function AvatarStack({ names, max = 3, size = 22 }: { names: string[]; max?: number; size?: number }) {
  const shown = names.slice(0, max);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {shown.map((n, i) => (
        <View key={`${n}-${i}`} style={{ marginLeft: i ? -size * 0.3 : 0 }}><Avatar name={n} size={size} ring /></View>
      ))}
      {names.length > max ? <T kind="caption" style={{ marginLeft: 4 }}>+{names.length - max}</T> : null}
    </View>
  );
}

// ── interaction ──────────────────────────────────────────────────────────────

/** A pressable that gives a little under the finger (spring), with a light tick. */
export function PressScale({
  children, onPress, onLongPress, style, accessibilityLabel, disabled,
}: {
  children: ReactNode; onPress?: () => void; onLongPress?: () => void; style?: StyleProp<ViewStyle>; accessibilityLabel?: string; disabled?: boolean;
}) {
  const s = useSharedValue(1);
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      onPressIn={() => { s.set(withSpring(0.97, { damping: 18, stiffness: 320 })); }}
      onPressOut={() => { s.set(withSpring(1, { damping: 14, stiffness: 260 })); }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Animated.View style={[anim, style]}>{children}</Animated.View>
    </Pressable>
  );
}

export function FilterChip({ label, on, onPress, icon, count }: { label: string; on: boolean; onPress: () => void; icon?: IconName; count?: number }) {
  return (
    <Pressable
      onPress={() => { haptic.light(); onPress(); }}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.fchip, on && styles.fchipOn]}
    >
      {icon ? <Ionicons name={icon} size={13} color={on ? colors.onPrimary : colors.ink2} style={{ marginRight: 5 }} /> : null}
      <Text style={[styles.fchipText, on && { color: colors.onPrimary }]} maxFontSizeMultiplier={CHROME_FONT_SCALE}>{label}</Text>
      {count ? <Text style={[styles.fchipCount, on && { color: colors.onPrimary }]} maxFontSizeMultiplier={CHROME_FONT_SCALE}>{count}</Text> : null}
    </Pressable>
  );
}

export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: spacing.lg }} style={{ flexGrow: 0, marginRight: -spacing.lg }}>
      {children}
    </ScrollView>
  );
}

export function SearchBar({ value, onChange, placeholder = 'Search', autoFocus }: { value: string; onChange: (s: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <View style={styles.search}>
      <Ionicons name="search" size={17} color={colors.muted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={styles.searchInput}
        autoFocus={autoFocus}
        returnKeyType="search"
        autoCorrect={false}
        maxLength={100}
        accessibilityLabel={placeholder}
        maxFontSizeMultiplier={CHROME_FONT_SCALE}
      />
      {value ? (
        <Pressable onPress={() => onChange('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The round green "+" above the tab bar. */
export function Fab({ onPress, label = 'New task', icon = 'add' }: { onPress: () => void; label?: string; icon?: IconName }) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', alignItems: 'flex-end', padding: 18, paddingBottom: 18 + Math.min(insets.bottom, 0) }]}>
      <PressScale onPress={() => { haptic.light(); onPress(); }} accessibilityLabel={label} style={styles.fab}>
        <Ionicons name={icon} size={28} color={colors.onPrimary} />
      </PressScale>
    </View>
  );
}

// ── headings & empty states ──────────────────────────────────────────────────

export function SectionTitle({ title, count, tone = 'ink', right }: { title: string; count?: number; tone?: 'ink' | 'bad' | 'warn' | 'ok'; right?: ReactNode }) {
  const fg = tone === 'ink' ? colors.ink : tone === 'ok' ? colors.green : colors[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
      <Text style={{ fontFamily: font.heading, fontSize: 15, color: fg }} maxFontSizeMultiplier={1.3}>{title}</Text>
      {count !== undefined ? (
        <View style={[styles.count, { backgroundColor: tone === 'ink' ? colors.line : tone === 'ok' ? colors.greenSoft : tone === 'bad' ? colors.badSoft : colors.warnSoft }]}>
          <Text style={{ fontFamily: font.bold, fontSize: 11, color: fg }} maxFontSizeMultiplier={1}>{count}</Text>
        </View>
      ) : null}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

/**
 * An empty state with a small drawn scene (soft rings + icon + sparkles) — never
 * a blank screen. `tone` "done" is the celebratory all-clear.
 */
export function Illustrated({ icon, title, hint, tone = 'calm', action }: { icon: IconName; title: string; hint?: string; tone?: 'calm' | 'done'; action?: ReactNode }) {
  const done = tone === 'done';
  return (
    <View style={styles.illo}>
      <Animated.View entering={ZoomIn.springify().damping(14)} style={styles.illoOuter}>
        <View style={styles.illoInner}>
          <Ionicons name={icon} size={30} color={colors.green} />
        </View>
        <Ionicons name="sparkles" size={14} color={done ? colors.warn : colors.greenOnDark} style={{ position: 'absolute', top: 6, right: 8 }} />
        <View style={[styles.dot, { top: 18, left: 4 }]} />
        <View style={[styles.dot, { bottom: 10, right: 2, width: 6, height: 6 }]} />
      </Animated.View>
      <T kind="h2" style={{ textAlign: 'center' }}>{title}</T>
      {hint ? <T kind="small" style={{ textAlign: 'center', maxWidth: 280 }}>{hint}</T> : null}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  barTrack: { height: 5, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden', flex: 1 },
  barFill: { height: 5, borderRadius: 3 },
  fchip: {
    flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.card, paddingHorizontal: 12, paddingVertical: 7,
  },
  fchipOn: { backgroundColor: colors.green, borderColor: colors.green },
  fchipText: { fontFamily: font.medium, fontSize: 13, color: colors.ink2 },
  fchipCount: { fontFamily: font.bold, fontSize: 12, color: colors.muted, marginLeft: 6 },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line,
    borderRadius: radius.md, paddingHorizontal: 12, height: 44,
  },
  searchInput: { flex: 1, fontFamily: font.regular, fontSize: 15, color: colors.ink, paddingVertical: 0 },
  fab: {
    width: 58, height: 58, borderRadius: 29, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center',
    shadowColor: colors.greenDeep, shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
  },
  count: { minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  illo: { alignItems: 'center', gap: 8, paddingVertical: spacing.xl, paddingHorizontal: spacing.lg },
  illoOuter: { width: 96, height: 96, borderRadius: 48, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  illoInner: {
    width: 62, height: 62, borderRadius: 31, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center',
    shadowColor: colors.green, shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2,
  },
  dot: { position: 'absolute', width: 8, height: 8, borderRadius: 4, backgroundColor: colors.greenOnDark, opacity: 0.6 },
});
