/**
 * The premium page header (owner's Accessories mockup, 2026-12-29): dark-green
 * photo band, round glass buttons for back / search / cart, small letter-spaced
 * line, large white title with a bright green swoosh, and a short subtitle.
 *
 *   <PageHeader overline="Department" title="Accessories" subtitle="…" overlap />
 *
 * `StackHeader` is the same band as the navigation header of every other screen,
 * wired once in app/_layout.tsx. Its words come from headerCopy.ts.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, type NativeStackHeaderProps } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../store';
import { goBack } from '../net/leave';
import { alpha, colors, font, fs, palette, radius, spacing } from '../theme';
import { BrandBackdrop, useLightStatusBar } from '../ui/BrandBackdrop';
import { Text } from '../ui/selectable';
import { BrandIconButton } from './AppHeader';
import { headerCopy } from './headerCopy';

/** Below this height the tall band takes too much of the screen. */
const SHORT_SCREEN = 700;

/** The bright stroke under a title. */
export function Swoosh({ width = 64 }: { width?: number }) {
  return (
    <LinearGradient
      colors={[palette.lime, palette.lime, alpha(palette.lime, 0)]}
      locations={[0, 0.45, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={[s.swoosh, { width }]}
    />
  );
}

function ShopButtons() {
  const router = useRouter();
  const { cart } = useApp();
  return (
    <>
      <BrandIconButton icon="search-outline" label="Search" onPress={() => router.push('/search')} />
      <BrandIconButton icon="cart-outline" label={`Cart, ${cart.totalItems} items`} badge={cart.totalItems} onPress={() => router.push('/(tabs)/cart')} />
    </>
  );
}

export function PageHeader({
  overline,
  title,
  subtitle,
  back = true,
  shop = true,
  right,
  short = false,
  overlap = false,
  rounded = false,
}: {
  overline?: string;
  title: string;
  subtitle?: string;
  back?: boolean;
  /** Search and cart buttons. */
  shop?: boolean;
  /** Anything else for the right side, before search and cart. */
  right?: ReactNode;
  /** One row, title beside the back button. */
  short?: boolean;
  /** Leaves room at the bottom for a card that rides the lower edge. */
  overlap?: boolean;
  rounded?: boolean;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  useLightStatusBar();
  const backButton = back ? <BrandIconButton icon="chevron-back" label="Back" onPress={() => goBack(router)} /> : null;
  const words = (
    <View style={short ? s.flex : undefined}>
      {overline ? <Text style={s.overline} numberOfLines={1}>{overline}</Text> : null}
      <Text style={short ? s.titleShort : s.title} numberOfLines={short ? 1 : 2} adjustsFontSizeToFit={short} minimumFontScale={0.7} accessibilityRole="header">{title}</Text>
      {short ? null : <Swoosh />}
      {subtitle && !short ? <Text style={s.subtitle} numberOfLines={2}>{subtitle}</Text> : null}
    </View>
  );
  return (
    <View style={[s.band, rounded && s.rounded, { paddingTop: insets.top + spacing.sm, paddingBottom: overlap ? 48 : short ? spacing.md + 2 : spacing.lg + 2 }]}>
      <BrandBackdrop />
      <View style={s.buttons}>
        {backButton}
        {short ? words : <View style={s.flex} />}
        {right}
        {shop ? <ShopButtons /> : null}
      </View>
      {short ? null : <View style={s.words}>{words}</View>}
    </View>
  );
}

/** The navigation header of every stack screen that has one. */
export function StackHeader({ route, options, back }: NativeStackHeaderProps) {
  const { height } = useWindowDimensions();
  const copy = headerCopy(route.name);
  const title = typeof options.title === 'string' ? options.title : '';
  const right = options.headerRight?.({ canGoBack: !!back, tintColor: palette.white });
  return (
    <View style={s.stack}>
      <PageHeader
        rounded
        title={title}
        overline={copy.overline}
        subtitle={copy.subtitle}
        short={copy.short || height < SHORT_SCREEN}
        shop={!!copy.shop}
        right={right}
        // A finished order or an upload in progress has nothing to go back to.
        back={options.headerBackVisible !== false}
      />
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  stack: { backgroundColor: colors.bg },
  band: { overflow: 'hidden' },
  rounded: { borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2, paddingHorizontal: spacing.lg, minHeight: 44 },
  words: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, maxWidth: 420 },
  overline: {
    fontFamily: font.bold, fontSize: fs(11), lineHeight: fs(15), letterSpacing: 2.4, textTransform: 'uppercase',
    color: alpha(palette.white, 0.82),
  },
  title: { fontFamily: font.extrabold, fontSize: fs(29), lineHeight: fs(35), letterSpacing: -0.6, color: palette.white, marginTop: 1, maxWidth: '82%' },
  titleShort: { fontFamily: font.extrabold, fontSize: fs(19), lineHeight: fs(24), letterSpacing: -0.3, color: palette.white },
  // A slight tilt and a tail that fades out read as a brush stroke, without an image.
  swoosh: { height: 4, borderRadius: 2, marginTop: 5, transform: [{ rotate: '-2deg' }] },
  subtitle: { fontFamily: font.medium, fontSize: fs(13.5), lineHeight: fs(19), color: alpha(palette.white, 0.86), marginTop: spacing.sm, maxWidth: '72%' },
});
