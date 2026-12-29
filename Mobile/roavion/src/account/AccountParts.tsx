/**
 * Small building blocks shared by the account screens (Karma, reviews, support,
 * consultation, affiliate, business account, tracking), so they all look like
 * the rest of the app: light page, white rounded cards, green accents.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, elevation, font, fs, radius, spacing, type } from '../theme';
import { EmptyState, LoadingState, PressScale } from '../ui';
import { useApp } from '../store';
import type { Customer } from '../api/account';
import { Text } from '../ui/selectable';

/**
 * Renders `children(customer)` once someone is signed in. While the app is still
 * checking it shows a loader; signed out, a sign-in invitation that comes back
 * here afterwards. It never renders a signed-in screen for a signed-out person.
 */
export function SignedIn({ next, title, children }: { next: string; title: string; children: (c: Customer) => ReactNode }) {
  const router = useRouter();
  const { customer } = useApp();
  if (customer === undefined) return <View style={s.page}><LoadingState /></View>;
  if (!customer) {
    return (
      <View style={s.page}>
        <EmptyState
          icon="person-outline"
          title={title}
          body="Sign in to your Autobacs account to continue."
          action={{ label: 'Sign in', onPress: () => router.replace(`/login?next=${encodeURIComponent(next)}` as never) }}
        />
      </View>
    );
  }
  return <>{children(customer)}</>;
}

/** White rounded card. */
export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.panel, style]}>{children}</View>;
}

/** Uppercase small heading above a group. */
export function GroupTitle({ children }: { children: ReactNode }) {
  return <Text style={s.groupTitle}>{children}</Text>;
}

/** Coloured pill for a status. */
export function Pill({ text, tone }: { text: string; tone: 'green' | 'gold' | 'grey' | 'red' }) {
  const t = PILL[tone];
  return (
    <View style={[s.pill, { backgroundColor: t.bg }]}>
      <Text style={[s.pillText, { color: t.fg }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

const PILL = {
  green: { bg: colors.greenSoft, fg: colors.green },
  gold: { bg: colors.goldSoft, fg: colors.ink2 },
  grey: { bg: colors.page, fg: colors.muted },
  red: { bg: colors.redSoft, fg: colors.red },
} as const;

/** A tappable list row with an icon (same look as the Account tab rows). */
export function LinkRow({ icon, label, detail, onPress, last }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail?: string;
  onPress: () => void;
  last?: boolean;
}) {
  return (
    <PressScale onPress={onPress} haptic="selection" scaleTo={0.985} style={[s.row, !last && s.rowBorder]} accessibilityLabel={label}>
      <View style={s.rowIcon}>
        <Ionicons name={icon} size={18} color={colors.green} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowLabel} numberOfLines={1}>{label}</Text>
        {detail ? <Text style={s.rowDetail} numberOfLines={2}>{detail}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.chrome} />
    </PressScale>
  );
}

/** Field error under an input. */
export function FieldError({ text }: { text?: string }) {
  if (!text) return null;
  return <Text style={s.fieldError} accessibilityLiveRegion="polite">{text}</Text>;
}

export const accountStyles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  lead: { ...type.body, color: colors.muted, marginBottom: spacing.lg },
  h2: { ...type.h2, color: colors.ink },
  small: { ...type.small, color: colors.muted },
});

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  panel: { backgroundColor: colors.card, borderRadius: radius.xl, padding: spacing.lg, ...elevation.card },
  groupTitle: { ...type.overline, color: colors.muted, marginBottom: spacing.sm, marginLeft: 4, marginTop: spacing.xl },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill },
  pillText: { fontFamily: font.semibold, fontSize: fs(11), letterSpacing: 0.3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.md, minHeight: 60, paddingVertical: spacing.sm },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontFamily: font.medium, fontSize: fs(15), color: colors.ink },
  rowDetail: { ...type.small, color: colors.muted, marginTop: 1 },
  fieldError: { ...type.caption, color: colors.red, marginTop: -spacing.md, marginBottom: spacing.md },
});
