/**
 * App bar + screen title — WhatsApp-style (owner, 2026-11-22; replaces the
 * dark website header from earlier the same day).
 *
 *   <AppHeader />                    // white bar: Autobacs logo left, search + cart icons right
 *   <ScreenTitle title="Shop" />     // large bold tab title, like WhatsApp's "Chats"
 *   <SearchField />                  // grey rounded search pill (opens search)
 *   <QuickChips chips={…} />         // "All / Fits my car / Offers / …" pill chips
 *
 * The bar is pinned by the screen (it does not scroll), white with a hairline
 * under it. The status bar stays dark (set in the root layout).
 *
 * Presentation only — every tap routes, nothing here fetches or decides. The
 * cart badge shows the count the cart store already holds (display only).
 */
import { memo, type ReactNode } from 'react';
import { Image as RNImage, ScrollView, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { alpha, colors, elevation, font, forest, palette, radius, spacing, fs, isDark } from '../theme';
import { useApp } from '../store';
import { CountBubble, PressScale } from '../ui';
import { BrandBackdrop, useLightStatusBar } from '../ui/BrandBackdrop';
import { useInbox } from '../notifications/useInbox';
import { fetchAddresses } from '../api/profile';
import { deliverLabel } from '../home/rules';
import { Text } from '../ui/selectable';

// Dark mode: the same logo with the black wordmark in white (assets/autobacs-logo-dark.png).
const LOGO = isDark ? require('../../assets/autobacs-logo-dark.png') : require('../../assets/autobacs-logo.png');
/** The website's own white logo (Front-end/web/public/images/autobacs-logo-v2-white.png), for the green band. */
const LOGO_WEBSITE = require('../../assets/autobacs-logo-v2-white.png');

type IconName = keyof typeof Ionicons.glyphMap;

/** A plain line icon in the app bar, 44pt target. */
function BarIcon({ icon, label, onPress, badge, onBrand }: { icon: IconName; label: string; onPress: () => void; badge?: number; onBrand?: boolean }) {
  return (
    <PressScale onPress={onPress} haptic="selection" scaleTo={0.9} hitSlop={4} style={s.barIcon} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={onBrand ? 25 : 24} color={onBrand ? palette.white : colors.ink} />
      {!!badge && badge > 0 && <CountBubble count={badge} style={s.badge} />}
    </PressScale>
  );
}

/** Grey rounded search pill (WhatsApp's "Ask Meta AI or Search"). Opens search. */
export function SearchField({ style, floating }: { style?: StyleProp<ViewStyle>; /** White, lifted, with a "my car" button: sits on the green band. */ floating?: boolean }) {
  const router = useRouter();
  const { garage } = useApp();
  const hint = garage ? `Parts for your ${garage.model || garage.make}` : 'Search parts & brands';
  return (
    <View style={[floating && s.searchFloatWrap, style]}>
      <PressScale
        onPress={() => router.push('/search')}
        haptic="selection"
        scaleTo={0.985}
        style={[s.search, floating && s.searchFloat]}
        accessibilityRole="search"
        accessibilityLabel={hint}
      >
        <Ionicons name="search" size={floating ? 21 : 19} color={floating ? colors.ink2 : colors.muted} />
        <Text style={[s.searchText, floating && s.searchTextFloat]} numberOfLines={1}>{hint}</Text>
        {floating && (
          <PressScale
            onPress={() => router.push('/garage')}
            haptic="light"
            scaleTo={0.9}
            style={s.searchAction}
            accessibilityRole="button"
            accessibilityLabel={garage ? 'My garage' : 'Add my car'}
          >
            <Ionicons name="car-sport-outline" size={20} color={palette.white} />
          </PressScale>
        )}
      </PressScale>
    </View>
  );
}

/**
 * A tab screen's title on the green band (Shop, Cart, Account…): white title,
 * optional line under it and icons on the right. The band fades into the page.
 */
export function BrandHeader({ title, subtitle, right, children, fadeTo = colors.bg }: { title: string; subtitle?: string; right?: ReactNode; children?: ReactNode; /** The page colour under the band, so the fade has no seam. */ fadeTo?: string }) {
  const insets = useSafeAreaInsets();
  useLightStatusBar();
  return (
    <View style={[s.brandHeader, { paddingTop: insets.top + spacing.sm }]}>
      <BrandBackdrop fadeTo={fadeTo} ridgeAt={0.42} scale={0.55} />
      <View style={s.brandRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.brandTitle} accessibilityRole="header" numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={s.brandSub} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

/** A round white-on-glass icon button for the green band. */
export function BrandIconButton({ icon, label, onPress, badge }: { icon: IconName; label: string; onPress: () => void; badge?: number }) {
  return (
    <PressScale onPress={onPress} haptic="selection" scaleTo={0.9} hitSlop={4} style={s.brandIconBtn} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={22} color={palette.white} />
      {!!badge && badge > 0 && <CountBubble count={badge} style={s.badge} />}
    </PressScale>
  );
}

/** Large bold tab title, like WhatsApp's "Chats". Optional right-side text action. */
export function ScreenTitle({ title, style }: { title: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[s.titleRow, style]}>
      <Text style={s.title} accessibilityRole="header" numberOfLines={1}>{title}</Text>
    </View>
  );
}

export interface QuickChip {
  key: string;
  label: string;
  icon?: IconName;
  selected?: boolean;
  onPress: () => void;
}

/** WhatsApp's "All / Unread / Favourites" chips: pill, tinted when selected. */
export function QuickChips({ chips, style }: { chips: QuickChip[]; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[s.chips, style]}>
      {chips.map((c) => (
        <PressScale
          key={c.key}
          onPress={c.onPress}
          haptic="selection"
          scaleTo={0.95}
          style={[s.chip, c.selected && s.chipOn]}
          accessibilityRole="button"
          accessibilityState={{ selected: !!c.selected }}
          accessibilityLabel={c.label}
        >
          {c.icon && <Ionicons name={c.icon} size={15} color={c.selected ? palette.white : colors.ink2} />}
          <Text style={[s.chipText, c.selected && s.chipTextOn]} numberOfLines={1}>{c.label}</Text>
        </PressScale>
      ))}
    </ScrollView>
  );
}

function AppHeader(_props: {
  /** @deprecated kept so old call sites compile; the bar has one shape now. */
  compact?: boolean;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { cart, customer } = useApp();
  const { unread } = useInbox();

  return (
    <View style={[s.wrap, { paddingTop: insets.top }]}>
      <View style={s.bar}>
        <RNImage source={LOGO} style={s.logo} resizeMode="contain" accessibilityRole="image" accessibilityLabel="Autobacs India" />
        <View style={{ flex: 1 }} />
        <BarIcon icon="search-outline" label="Search" onPress={() => router.push('/search')} />
        {customer ? (
          <BarIcon
            icon="notifications-outline"
            label={unread ? `Updates, ${unread} unread` : 'Updates'}
            onPress={() => router.push('/notifications')}
            badge={unread}
          />
        ) : null}
        <BarIcon icon="cart-outline" label={`Cart, ${cart.totalItems} items`} onPress={() => router.push('/(tabs)/cart')} badge={cart.totalItems} />
      </View>
    </View>
  );
}

export default memo(AppHeader);

/**
 * Home's top (owner's final mockup, 2026-12-13): deep green band with the
 * website's white logo and search / updates / cart; a "Deliver to …" line
 * (the default saved address); a white search bar with a "Select Vehicle"
 * button; then the category icons riding the band's lower edge. It scrolls
 * with the page.
 */
export const HomeHeader = memo(function HomeHeader({ children }: { children?: ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { cart, customer, garage } = useApp();
  const { unread } = useInbox();
  // The smallest phones: a shorter label, so the search hint is not cut.
  const tiny = useWindowDimensions().width < 350;
  useLightStatusBar();
  const addresses = useQuery({
    queryKey: ['addresses'],
    queryFn: ({ signal }) => fetchAddresses(signal),
    enabled: !!customer,
    staleTime: 5 * 60_000,
  });
  const deliverTo = customer ? deliverLabel(addresses.data) : null;
  const car = garage ? garage.model || garage.make : null;
  return (
    <View style={{ paddingTop: insets.top }}>
      <BrandBackdrop fadeTo={colors.screen} ridgeAt={0.3} scale={0.8} />
      <View style={s.bar}>
        <RNImage source={LOGO_WEBSITE} style={s.logoBrand} resizeMode="contain" accessibilityRole="image" accessibilityLabel="Autobacs India" />
        <View style={{ flex: 1 }} />
        <BarIcon onBrand icon="search-outline" label="Search" onPress={() => router.push('/search')} />
        <PressScale
          onPress={() => router.push(customer ? '/notifications' : '/login')}
          haptic="selection"
          scaleTo={0.9}
          hitSlop={4}
          style={s.barIcon}
          accessibilityRole="button"
          accessibilityLabel={unread ? `Updates, ${unread} unread` : 'Updates'}
        >
          <Ionicons name="notifications-outline" size={25} color={palette.white} />
          {!!unread && <View style={s.dot} />}
        </PressScale>
        <PressScale
          onPress={() => router.push('/(tabs)/cart')}
          haptic="selection"
          scaleTo={0.9}
          hitSlop={4}
          style={s.barIcon}
          accessibilityRole="button"
          accessibilityLabel={`Cart, ${cart.totalItems} items`}
        >
          <Ionicons name="cart-outline" size={26} color={palette.white} />
          {cart.totalItems > 0 && (
            <View style={s.limeBadge}>
              <Text style={s.limeBadgeText}>{cart.totalItems > 99 ? '99+' : cart.totalItems}</Text>
            </View>
          )}
        </PressScale>
      </View>

      <PressScale
        onPress={() => router.push(customer ? '/addresses' : '/login')}
        haptic="selection"
        scaleTo={0.985}
        style={s.deliver}
        accessibilityRole="button"
        accessibilityLabel={deliverTo ? `Deliver to ${deliverTo}. Change address` : 'Add a delivery address'}
      >
        <Ionicons name="location" size={18} color={palette.white} />
        <Text style={s.deliverText} numberOfLines={1}>
          {deliverTo ? 'Deliver to ' : ''}
          <Text style={s.deliverStrong}>{deliverTo ?? (customer ? 'Add a delivery address' : 'Sign in to set your address')}</Text>
        </Text>
        <Ionicons name="chevron-down" size={17} color={palette.white} />
      </PressScale>

      <View style={s.homeSearchWrap}>
        <View style={[s.search, s.searchFloat, s.homeSearch]}>
          <PressScale
            onPress={() => router.push('/search')}
            haptic="selection"
            scaleTo={0.985}
            style={s.searchHit}
            accessibilityRole="search"
            accessibilityLabel="Find parts for your car"
          >
            <Ionicons name="search" size={20} color={colors.ink2} />
            <Text style={[s.searchText, s.searchTextFloat, s.homeSearchText]} numberOfLines={1}>Search parts</Text>
          </PressScale>
          <View style={s.searchDivider} />
          <PressScale
            onPress={() => router.push('/garage')}
            haptic="light"
            scaleTo={0.95}
            style={s.vehicle}
            accessibilityRole="button"
            accessibilityLabel={car ? `Vehicle: ${car}. Change` : 'Select vehicle'}
          >
            <Ionicons name="car-outline" size={19} color={colors.green} />
            <Text style={s.vehicleText} numberOfLines={1}>{car ?? (tiny ? 'My car' : 'Select Vehicle')}</Text>
            <Ionicons name="chevron-down" size={14} color={colors.green} />
          </PressScale>
        </View>
      </View>
      {children}
    </View>
  );
});

const s = StyleSheet.create({
  wrap: {
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    zIndex: 2,
  },
  bar: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: spacing.lg, paddingRight: spacing.sm },
  // The wordmark is 960×226; 32pt tall keeps "Powered By Autobacs India" legible.
  logo: { width: 136, height: 32 },
  logoBrand: { width: 150, height: 36 },
  dot: { position: 'absolute', top: 9, right: 9, width: 10, height: 10, borderRadius: 5, backgroundColor: palette.lime, borderWidth: 1.5, borderColor: forest.top },
  limeBadge: {
    position: 'absolute', top: 3, right: 0, minWidth: 19, height: 19, borderRadius: 10, paddingHorizontal: 4,
    backgroundColor: palette.lime, alignItems: 'center', justifyContent: 'center',
  },
  limeBadgeText: { fontFamily: font.bold, fontSize: fs(11), color: palette.greenDeep },
  deliver: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    marginHorizontal: spacing.lg, marginTop: spacing.xs, height: 38, paddingHorizontal: spacing.md + 2,
    borderRadius: radius.pill, backgroundColor: alpha(palette.white, 0.1), borderWidth: 1, borderColor: alpha(palette.white, 0.14),
  },
  deliverText: { flex: 1, fontFamily: font.regular, fontSize: fs(14.5), color: alpha(palette.white, 0.9) },
  deliverStrong: { fontFamily: font.bold, color: palette.white },
  searchHit: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: '100%' },
  searchDivider: { width: StyleSheet.hairlineWidth * 2, height: 26, backgroundColor: colors.line, marginHorizontal: 6 },
  vehicle: {
    flexDirection: 'row', alignItems: 'center', gap: 4, height: 36, maxWidth: 150, paddingHorizontal: 10,
    borderRadius: radius.pill, backgroundColor: colors.greenSoft,
  },
  vehicleText: { flexShrink: 1, fontFamily: font.bold, fontSize: fs(12.5), color: colors.green },
  homeSearch: { paddingLeft: 14, paddingRight: 7 },
  homeSearchText: { fontSize: fs(14), color: colors.muted },
  barIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 4, right: 2 },

  titleRow: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  title: { fontFamily: font.extrabold, fontSize: fs(25), lineHeight: fs(30), letterSpacing: -0.5, color: colors.ink },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    height: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.searchFill,
  },
  searchText: { flex: 1, fontFamily: font.regular, fontSize: fs(15), color: colors.muted },
  searchFloatWrap: { borderRadius: radius.pill, ...elevation.e3 },
  homeSearchWrap: { borderRadius: radius.pill, marginHorizontal: spacing.lg, marginTop: spacing.md, ...elevation.e3 },
  searchFloat: { height: 48, backgroundColor: colors.card, paddingLeft: spacing.lg + 2, paddingRight: 6 },
  searchTextFloat: { fontSize: fs(15.5), color: colors.ink2 },
  searchAction: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },

  brandHeader: { paddingBottom: spacing.xxl + 4 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  brandTitle: { fontFamily: font.extrabold, fontSize: fs(25), lineHeight: fs(30), letterSpacing: -0.5, color: palette.white },
  brandSub: { fontFamily: font.medium, fontSize: fs(13), color: alpha(palette.white, 0.8), marginTop: 2 },
  brandIconBtn: {
    width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
    backgroundColor: alpha(palette.white, 0.14), borderWidth: 1, borderColor: alpha(palette.white, 0.22),
  },

  chips: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.card,
    ...elevation.e1,
  },
  chipOn: { backgroundColor: colors.green, borderColor: colors.green },
  chipText: { fontFamily: font.medium, fontSize: fs(14), color: colors.ink2 },
  chipTextOn: { fontFamily: font.bold, color: palette.white },
});
