/**
 * The top of the app in the fresh theme: the dark green hero on Home (logo,
 * bell, avatar, date line, greeting) and the same bell + avatar for the plain
 * top bar on the other tabs. Drawn with a gradient and soft hill shapes, so it
 * needs no photo; pass `photo` to put a picture on the right when one is added.
 */
import { useCallback, type ReactNode } from 'react';
import { Image, View, type ImageSourcePropType } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMe } from '../auth/session';
import { useUnread } from '../push/useUnread';
import { colors, font, gradients, spacing, statusBarStyle } from '../theme';
import { Logo } from './index';
import { initialsOf } from './premium';
import { MenuButton } from './MenuDrawer';
import { Pressable, Text } from './selectable';

/** How far the first card slides up over the hero. */
export const HERO_OVERLAP = 34;

/** Notifications bell with the server's unread count (also the app icon badge). */
export function Bell({ onDark }: { onDark?: boolean }) {
  const n = useUnread() ?? 0;
  return (
    <Pressable
      onPress={() => router.push('/inbox')}
      accessibilityRole="button"
      accessibilityLabel={n ? `Notifications, ${n} unread` : 'Notifications'}
      hitSlop={8}
      style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name="notifications-outline" size={25} color={onDark ? colors.white : colors.ink} />
      {n ? (
        <View style={{ position: 'absolute', top: 2, right: 0, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: onDark ? colors.heroTop : colors.bg }}>
          <Text style={{ fontFamily: font.bold, fontSize: 9.5, color: colors.onPrimary }} maxFontSizeMultiplier={1}>{n > 99 ? '99+' : n}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** The gear: opens Settings (look, sounds, text size, notifications, sign out). */
export function SettingsButton({ onDark }: { onDark?: boolean }) {
  return (
    <Pressable
      onPress={() => router.push('/settings')}
      accessibilityRole="button"
      accessibilityLabel="Settings"
      hitSlop={8}
      style={{ width: 36, height: 40, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name="settings-outline" size={23} color={onDark ? colors.white : colors.ink} />
    </Pressable>
  );
}

export function MeButton({ onDark }: { onDark?: boolean }) {
  const me = useMe();
  return (
    <Pressable
      onPress={() => router.navigate('/me')}
      accessibilityRole="button"
      accessibilityLabel={`${me.name}. My profile`}
      style={{
        width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
        backgroundColor: onDark ? colors.white : colors.greenSoft,
      }}
    >
      <Text style={{ fontFamily: font.bold, fontSize: 13.5, color: colors.green }} maxFontSizeMultiplier={1}>{initialsOf(me.name) || '•'}</Text>
    </Pressable>
  );
}

/** Soft hills along the bottom of the hero (rotated squares; purely decorative). */
function Hills() {
  const hill = (left: number | string, size: number, bottom: number, opacity: number) => (
    <View
      key={`${left}-${size}`}
      style={{ position: 'absolute', left: left as number, bottom, width: size, height: size, borderRadius: size * 0.22, backgroundColor: colors.greenOnDark, opacity, transform: [{ rotate: '45deg' }] }}
    />
  );
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={{ position: 'absolute', right: -40, top: -50, width: 220, height: 220, borderRadius: 110, backgroundColor: colors.greenLime, opacity: 0.1 }} />
      <View style={{ position: 'absolute', right: 30, top: 20, width: 90, height: 90, borderRadius: 45, backgroundColor: colors.greenLime, opacity: 0.1 }} />
      {hill('38%', 190, -120, 0.1)}
      {hill('62%', 240, -150, 0.13)}
      {hill('84%', 170, -110, 0.09)}
      {hill('12%', 150, -115, 0.06)}
    </View>
  );
}

/**
 * The green gradient block itself. It breaks out of the screen's side and top
 * padding; the card that follows slides up over it by HERO_OVERLAP.
 */
export function HeroShell({ children, photo, top = true }: { children: ReactNode; photo?: ImageSourcePropType; top?: boolean }) {
  const insets = useSafeAreaInsets();
  // The clock and battery icons must be white over the green, and dark again on every other screen.
  useFocusEffect(useCallback(() => {
    setStatusBarStyle('light');
    return () => setStatusBarStyle(statusBarStyle);
  }, []));
  return (
    <LinearGradient
      colors={gradients.hero}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      style={{ marginHorizontal: -spacing.lg, marginTop: -spacing.lg, paddingTop: (top ? insets.top : 0) + 12, paddingHorizontal: 20, paddingBottom: HERO_OVERLAP + 26, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden' }}
    >
      <Hills />
      {photo ? (
        <Image source={photo} resizeMode="cover" style={{ position: 'absolute', right: 0, bottom: 0, width: '62%', height: '78%', opacity: 0.95 }} accessibilityIgnoresInvertColors />
      ) : null}
      {children}
    </LinearGradient>
  );
}

export function Hero({ line, greeting, name, photo }: { line: string; greeting: string; name: string; photo?: ImageSourcePropType }) {
  return (
    <HeroShell photo={photo}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <MenuButton onDark />
          <Logo size={36} onDark />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Bell onDark />
          <SettingsButton onDark />
          <MeButton onDark />
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22 }}>
        <Ionicons name="calendar-outline" size={16} color={colors.white} />
        <Text style={{ fontFamily: font.medium, fontSize: 14, color: colors.white, flexShrink: 1 }} numberOfLines={1} maxFontSizeMultiplier={1.3}>{line}</Text>
      </View>
      <View accessible accessibilityRole="header" accessibilityLabel={`${greeting}, ${name}`} style={{ marginTop: 8 }}>
        <Text style={{ fontFamily: font.heading, fontSize: 27, lineHeight: 33, color: colors.white }} maxFontSizeMultiplier={1.25}>{greeting},</Text>
        <Text style={{ fontFamily: font.extrabold, fontSize: 31, lineHeight: 37, color: colors.greenLime }} numberOfLines={1} maxFontSizeMultiplier={1.25}>{name}</Text>
        <View style={{ width: 44, height: 4, borderRadius: 2, backgroundColor: colors.greenBright, marginTop: 6 }} />
      </View>
    </HeroShell>
  );
}
