/**
 * Shared look for Sign in / Create account: the green photo band of every page
 * with the white Autobacs logo, then a soft sheet holding the form. Look only — the
 * screens own every field, check and server call.
 */
import { useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { alpha, colors, font, palette, radius, spacing, type, fs } from '../theme';
import { BrandIconButton } from '../components/AppHeader';
import { goBack } from '../net/leave';
import { PressScale } from '../ui';
import { BrandBackdrop, useLightStatusBar } from '../ui/BrandBackdrop';
import { KeyboardPage } from '../ui/KeyboardPage';
import { Text } from '../ui/selectable';

// White wordmark: the band behind it is dark green.
const LOGO = require('../../assets/autobacs-logo-dark.png');

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  useLightStatusBar();
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <KeyboardPage fullWidth style={s.screen} contentContainerStyle={{ flexGrow: 1 }} bounces={false}>
        <View style={[s.band, { paddingTop: insets.top + spacing.sm }]}>
          <BrandBackdrop />
          <BrandIconButton icon="chevron-back" label="Go back" onPress={() => goBack(router)} />
          <View style={s.brandRow}>
            {/* The real logo, as in the website header — never plain text. */}
            <Image source={LOGO} style={s.logo} contentFit="contain" accessibilityLabel="Autobacs India" />
          </View>
          <Text style={s.title} accessibilityRole="header">{title}</Text>
          <Text style={s.subtitle}>{subtitle}</Text>
        </View>
        <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.xl }]}>
          <View style={s.form}>{children}</View>
        </View>
      </KeyboardPage>
    </>
  );
}

type FieldProps = TextInputProps & {
  ref?: Ref<TextInputInstance>;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Adds a Show/Hide toggle for passwords. */
  secureToggle?: { shown: boolean; onToggle: () => void };
};

/** Labelled input with a green focus ring. */
export function Field({ label, icon, secureToggle, style, onFocus, onBlur, ...rest }: FieldProps) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ marginBottom: spacing.lg }}>
      <Text style={s.label}>{label}</Text>
      <View style={[s.inputWrap, focus && s.inputFocus]}>
        {icon && <Ionicons name={icon} size={18} color={focus ? colors.green : colors.steel} />}
        <TextInput
          {...rest}
          onFocus={(e) => {
            setFocus(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocus(false);
            onBlur?.(e);
          }}
          style={[s.input, style]}
          placeholderTextColor={colors.steel}
          selectionColor={colors.green}
        />
        {secureToggle && (
          <PressScale onPress={secureToggle.onToggle} hitSlop={8} haptic="selection" accessibilityLabel={secureToggle.shown ? 'Hide password' : 'Show password'}>
            <Text style={s.show}>{secureToggle.shown ? 'Hide' : 'Show'}</Text>
          </PressScale>
        )}
      </View>
    </View>
  );
}

/** Error / notice line under the form. */
export function FormMessage({ text, tone }: { text: string; tone: 'error' | 'notice' }) {
  if (!text) return null;
  const err = tone === 'error';
  return (
    <View style={[s.msg, { backgroundColor: err ? colors.redSoft : colors.greenSoft }]} accessibilityLiveRegion="polite">
      <Ionicons name={err ? 'alert-circle' : 'checkmark-circle'} size={16} color={err ? colors.red : colors.green} />
      <Text style={[s.msgText, { color: err ? colors.red : colors.green }]}>{text}</Text>
    </View>
  );
}


const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  band: { paddingHorizontal: spacing.xl, paddingBottom: spacing.xxl + spacing.lg, overflow: 'hidden' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xl },
  logo: { width: 150, height: 35 },
  title: { ...type.display, color: palette.white, marginTop: spacing.lg },
  subtitle: { ...type.body, maxWidth: '78%', color: alpha(palette.white, 0.86), marginTop: spacing.xs },
  sheet: {
    flex: 1, backgroundColor: colors.bg, marginTop: -spacing.xl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.xl, paddingTop: spacing.xl,
  },
  form: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink2, marginBottom: 6 },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.lg,
    backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line,
  },
  inputFocus: { borderColor: colors.green, borderWidth: 1.5 },
  input: { flex: 1, paddingVertical: 12, fontFamily: font.regular, fontSize: fs(15), color: colors.ink },
  show: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  msg: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  msgText: { flex: 1, fontFamily: font.medium, fontSize: fs(13), lineHeight: fs(18) },
});
