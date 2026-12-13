/**
 * Bottom tab bar — floating white card (owner's final mockup, 2026-12-13):
 * rounded, lifted off the page with a soft shadow; the ACTIVE tab is a solid
 * green pill with its icon and label in white. Earlier (2026-11-22) it was a
 * WhatsApp-style flat bar; the notes below still describe the plumbing.
 *
 *   <Tabs tabBar={(p) => <FloatingTabBar {...p} />} …>
 *
 * A white bar with a hairline top border. Every tab is an icon over a label.
 * The ACTIVE tab sits inside a soft green-tint pill, with a bold label and a
 * brand-green icon, like WhatsApp's light theme. Reels is an ordinary tab in
 * the centre (no raised disc). The cart count is a round green badge, like an
 * unread count.
 *
 * Icons/labels come from each screen's `title` + `tabBarIcon` options, and the
 * count from `tabBarBadge`. The bar stays IN the layout (screens end above it),
 * and under it sits the real bottom inset: iPhone home indicator, Android
 * gesture bar or 3-button nav (edge-to-edge is forced on Android).
 *
 * `useTabBarSpace()` returns the bar's total height for anything that must
 * float above it (toast, FAB) from inside a tab screen. The component keeps
 * its old name and accepts the old `darkRoutes` / `centerRoute` props, which
 * are ignored now, so existing call sites still compile.
 */
import { useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ComponentProps } from 'react';
import type { Tabs } from 'expo-router';
import { CHROME_FONT_SCALE, colors, elevation, font, fs, palette } from '../theme';
import { PressScale, haptic } from './motion';
import { CountBubble } from './primitives';

/** Height of the bar itself (above the bottom inset). */
export const TAB_BAR_HEIGHT = 70;
const MIN_BOTTOM = 8;

/** Props expo-router's <Tabs tabBar> passes in (derived so we don't import router internals). */
export type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export function useTabBarSpace(): number {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + Math.max(insets.bottom, MIN_BOTTOM);
}

export function FloatingTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
  hiddenRoutes,
}: BottomTabBarProps & {
  /** @deprecated ignored — the bar is always white now. */
  darkRoutes?: string[];
  /** @deprecated ignored — Reels is an ordinary tab now. */
  centerRoute?: string;
  /** Route names that are tab screens but get no button (the cart, reached from the header). */
  hiddenRoutes?: string[];
}) {
  const [kb, setKb] = useState(false);
  useEffect(() => {
    // Android pushes the bar above the keyboard; hide it like the system does.
    if (Platform.OS !== 'android') return;
    const a = Keyboard.addListener('keyboardDidShow', () => setKb(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKb(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  const focused = state.routes[state.index];
  const focusedOpts = descriptors[focused.key]?.options;
  const flat = StyleSheet.flatten(focusedOpts?.tabBarStyle) as { display?: string } | undefined;
  if (kb || flat?.display === 'none') return null;

  return (
    <View style={[s.outer, { paddingBottom: Math.max(insets.bottom, MIN_BOTTOM) }]}>
    <View style={s.bar} accessibilityRole="tablist">
      {state.routes.map((route, index) => {
        if (hiddenRoutes?.includes(route.name)) return null;
        const { options } = descriptors[route.key];
        const isFocused = index === state.index;
        const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : options.title ?? route.name;
        const onPress = () => {
          haptic.selection();
          const ev = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!isFocused && !ev.defaultPrevented) navigateToTab(route.key);
        };
        const onLongPress = () => emitter.emit({ type: 'tabLongPress', target: route.key });
        const color = isFocused ? palette.white : colors.ink2;
        const badge = typeof options.tabBarBadge === 'number' ? options.tabBarBadge : 0;
        return (
          <PressScale
            key={route.key}
            onPress={onPress}
            onLongPress={onLongPress}
            scaleTo={0.92}
            style={[s.item, isFocused && s.itemOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isFocused }}
            accessibilityLabel={options.tabBarAccessibilityLabel ?? `${label}, tab`}
          >
            <View style={s.pill}>
              {options.tabBarIcon?.({ focused: isFocused, color, size: 23 })}
              {badge > 0 && <CountBubble count={badge} style={s.badge} />}
            </View>
            <Text style={[s.label, isFocused && s.labelOn]} numberOfLines={1} maxFontSizeMultiplier={CHROME_FONT_SCALE}>
              {label}
            </Text>
          </PressScale>
        );
      })}
    </View>
    </View>
  );
}

const s = StyleSheet.create({
  outer: { backgroundColor: colors.screen, paddingHorizontal: 10, paddingTop: 4 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 26,
    padding: 6,
    height: TAB_BAR_HEIGHT - 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    ...elevation.e3,
  },
  item: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', gap: 1, borderRadius: 20 },
  itemOn: { backgroundColor: colors.green },
  pill: { height: 26, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: font.medium, fontSize: fs(11.5), color: colors.ink2 },
  labelOn: { fontFamily: font.bold, color: palette.white },
  badge: { position: 'absolute', top: -4, right: -12 },
});
