/**
 * Building blocks every screen uses — the approved mockup's look: light page,
 * soft floating white cards, rounded green primary actions, soft status chips.
 */
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { colors, font, radius, shadow, spacing, type } from '../theme';
import { Pressable, Text } from './selectable';

export type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Largest font scale for text inside fixed-size chrome (buttons, chips,
 * segmented tabs, inputs). Body text still follows the phone's setting; only
 * these are capped so Android "Largest" text never clips a button label.
 */
export const CHROME_FONT_SCALE = 1.25;

export function T({
  kind = 'body',
  style,
  children,
  numberOfLines,
  selectable,
}: {
  kind?: keyof typeof type;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  /** Long-press to copy (a bank account, a reference). */
  selectable?: boolean;
}) {
  return (
    <Text style={[type[kind], style]} numberOfLines={numberOfLines} selectable={selectable}>
      {children}
    </Text>
  );
}

// ── brand ────────────────────────────────────────────────────────────────────

const badge = require('../../assets/badge.png');

/** Logo A + "AUTOBACS / RV WORKSPACE" lockup (the owner-approved Autobacs mark). Never plain text. */
export function Logo({ size = 30, wordmark = true, onDark }: { size?: number; wordmark?: boolean; onDark?: boolean }) {
  return (
    <View style={styles.row} accessible accessibilityRole="image" accessibilityLabel="Autobacs RV Workspace">
      <Image source={badge} style={{ width: size, height: size }} resizeMode="contain" />
      {wordmark ? (
        <View style={{ marginLeft: 8 }}>
          <Text style={[styles.wm, { fontSize: size * 0.5, lineHeight: size * 0.56 }, onDark && { color: colors.white }]}>AUTOBACS</Text>
          <Text style={[styles.wmSub, { fontSize: size * 0.33, letterSpacing: size * 0.03 }, onDark && { color: colors.greenLime }]}>RV WORKSPACE</Text>
        </View>
      ) : null}
    </View>
  );
}

// ── layout ───────────────────────────────────────────────────────────────────

export function Screen({
  children,
  scroll = true,
  edges = [],
  contentStyle,
  refreshing,
  onRefresh,
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  contentStyle?: StyleProp<ViewStyle>;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={edges}>
      {/* react-native-keyboard-controller behaves the same on both phones. RN's KeyboardAvoidingView
          did nothing on Android (the app draws edge to edge, so the window no longer shrinks for the
          keyboard) and the keyboard covered the box being typed in. The scroll view scrolls the
          focused box into view just above the keyboard; a fixed page (a chat) shrinks instead, so
          its composer sits right on top of the keyboard. */}
      {scroll ? (
        <KeyboardAwareScrollView
          contentContainerStyle={[styles.content, contentStyle]}
          keyboardShouldPersistTaps="handled"
          bottomOffset={spacing.xl}
          refreshControl={
            onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.green} /> : undefined
          }
        >
          {children}
        </KeyboardAwareScrollView>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <View style={[{ flex: 1 }, contentStyle]}>{children}</View>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.between, style]}>{children}</View>;
}

/** A list row with a hairline under it (not under the last one). */
export function Li({ children, last }: { children: ReactNode; last?: boolean }) {
  return <View style={[styles.li, last && { borderBottomWidth: 0 }]}>{children}</View>;
}

// ── chips & buttons ──────────────────────────────────────────────────────────

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'grey';
const TONES: Record<Tone, { bg: string; fg: string }> = {
  ok: { bg: colors.greenSoft, fg: colors.green },
  warn: { bg: colors.warnSoft, fg: colors.warn },
  bad: { bg: colors.badSoft, fg: colors.bad },
  info: { bg: colors.infoSoft, fg: colors.info },
  grey: { bg: colors.bg, fg: colors.muted },
};

export function Chip({ label, tone = 'grey', icon }: { label: string; tone?: Tone; icon?: IconName }) {
  const t = TONES[tone];
  return (
    <View style={[styles.chip, { backgroundColor: t.bg }, tone === 'grey' && styles.chipGrey]}>
      {icon ? <Ionicons name={icon} size={12} color={t.fg} style={{ marginRight: 4 }} /> : null}
      <Text style={[styles.chipText, { color: t.fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_FONT_SCALE}>{label}</Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = 'outline',
  loading,
  disabled,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'outline' | 'ghost' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  const primary = variant === 'primary';
  const fg = primary ? colors.onPrimary : variant === 'danger' ? colors.bad : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.btn,
        primary && styles.btnPrimary,
        variant === 'ghost' && styles.btnGhost,
        (disabled || loading) && { opacity: 0.5 },
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Ionicons name={icon} size={18} color={fg} style={{ marginRight: 8 }} /> : null}
          <Text style={[styles.btnText, { color: fg }, { flexShrink: 1 }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_FONT_SCALE}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** Segmented choice (leave type, full/half day). */
export function Segmented<V extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: V; label: string; disabled?: boolean }[];
  value: V | null;
  onChange: (v: V) => void;
}) {
  return (
    <View style={styles.seg}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: o.disabled }}
            disabled={o.disabled}
            onPress={() => onChange(o.value)}
            style={[styles.segItem, value == null && styles.segIdle, on && styles.segOn, o.disabled && { opacity: 0.4 }]}
          >
            <Text style={[styles.segText, on && { color: colors.green, fontFamily: font.bold }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_FONT_SCALE}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, error, onFocus, onBlur, ...input }: { label: string; error?: string } & TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        maxFontSizeMultiplier={CHROME_FONT_SCALE}
        {...input}
        onFocus={(e) => { setFocused(true); onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); onBlur?.(e); }}
        style={[styles.input, focused && styles.inputFocus, error ? { borderColor: colors.bad } : null, input.multiline && { minHeight: 72, textAlignVertical: 'top' }]}
      />
      {error ? <Text style={[type.small, { color: colors.bad }]}>{error}</Text> : null}
    </View>
  );
}

/**
 * A password box with an eye button to show what was typed. Hidden again each
 * time the box loses focus or the screen opens, so a password is never left on
 * show. Not for one-time codes or anything that is not a password.
 */
export function PasswordField({ label, error, onBlur, onFocus, ...input }: { label: string; error?: string } & Omit<TextInputProps, 'secureTextEntry' | 'multiline'>) {
  const [shown, setShown] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <View style={{ justifyContent: 'center' }}>
        <TextInput
          placeholderTextColor={colors.muted}
          maxFontSizeMultiplier={CHROME_FONT_SCALE}
          autoCapitalize="none"
          autoCorrect={false}
          {...input}
          secureTextEntry={!shown}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => {
            setShown(false);
            setFocused(false);
            onBlur?.(e);
          }}
          style={[styles.input, { paddingRight: 48 }, focused && styles.inputFocus, error ? { borderColor: colors.bad } : null]}
        />
        <Pressable
          onPress={() => setShown((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={shown ? 'Hide password' : 'Show password'}
          hitSlop={10}
          style={{ position: 'absolute', right: 4, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name={shown ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
        </Pressable>
      </View>
      {error ? <Text style={[type.small, { color: colors.bad }]}>{error}</Text> : null}
    </View>
  );
}

// ── states ───────────────────────────────────────────────────────────────────

export function Loading({ label }: { label?: string }) {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.green} />
      {label ? <T kind="small" style={{ marginTop: 8 }}>{label}</T> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Card style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl }}>
      <View style={[styles.stateIcon, { backgroundColor: colors.warnSoft }]}>
        <Ionicons name="cloud-offline-outline" size={26} color={colors.warn} />
      </View>
      <T style={{ textAlign: 'center' }}>{message}</T>
      {onRetry ? <Button label="Try again" icon="refresh-outline" onPress={onRetry} /> : null}
    </Card>
  );
}

/** The endpoint is not deployed yet. Calm, not an error. */
export function ComingSoon({ what }: { what: string }) {
  return (
    <Card style={{ alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl }}>
      <View style={[styles.stateIcon, { backgroundColor: colors.greenSoft }]}>
        <Ionicons name="time-outline" size={26} color={colors.green} />
      </View>
      <T kind="h2">Coming soon</T>
      <T kind="small" style={{ textAlign: 'center' }}>
        {what} will show here once it is switched on. Nothing is wrong with your phone.
      </T>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  wm: { fontFamily: font.extrabold, color: colors.ink, letterSpacing: 0.4 },
  wmSub: { fontFamily: font.bold, color: colors.green, marginTop: -1 },
  screen: { flex: 1, backgroundColor: colors.bg },
  // Tablets: one readable column, centred (phones are narrower than this anyway).
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl, width: '100%', maxWidth: 760, alignSelf: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, ...shadow.card },
  li: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  chip: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start' },
  chipGrey: { borderWidth: 1, borderColor: colors.line },
  chipText: { fontFamily: font.bold, fontSize: 11.5 },
  btn: {
    minHeight: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  btnPrimary: { backgroundColor: colors.green, borderColor: colors.green, ...shadow.raised, shadowOpacity: 0.18, elevation: 4 },
  btnGhost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  btnText: { fontFamily: font.bold, fontSize: 15 },
  seg: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: colors.line },
  segItem: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingVertical: 9, paddingHorizontal: 4, minHeight: 40 },
  segOn: { backgroundColor: colors.card, ...shadow.card, shadowOpacity: 0.12, elevation: 2 },
  /** Nothing chosen yet: every option looks tappable, not switched off. */
  segIdle: { backgroundColor: colors.card },
  segText: { fontFamily: font.medium, fontSize: 13, color: colors.muted },
  label: { fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: colors.ink2 },
  inputFocus: { borderColor: colors.green, borderWidth: 1.5 },
  stateIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontFamily: font.regular,
    fontSize: 15,
    color: colors.ink,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
});

export { haptic } from './haptics';
export { OfflineBanner } from './OfflineBanner';
