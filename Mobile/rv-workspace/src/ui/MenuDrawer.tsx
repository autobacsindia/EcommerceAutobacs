/**
 * The hamburger menu (owner, 2026-12-09: "use the hamburger to select the
 * folder fastly"). One button, on Home, on every tab's top bar and on every
 * inner screen, opens a panel from the left with:
 *   - the bottom tabs (Home, Tasks, Orders, Leads, Me) as quick chips,
 *   - a Find box,
 *   - the team's main folders, then my pinned shortcuts,
 *   - every other section, grouped and all open, so one tap reaches any folder.
 * What is listed comes from lib/sections.ts — the same list Home shows, which
 * only arranges what lib/roles.ts already allows. Opening a section counts
 * towards "most used", exactly like opening it from Home.
 */
import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, Modal, ScrollView, View, useWindowDimensions } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAccess, useMe } from '../auth/session';
import { roleLine } from '../lib/roles';
import { groupSections, mainSections, searchSections, sectionsFor, withInstallerJourney, withoutSwitchedOff, type Section } from '../lib/sections';
import { useUsage } from '../lib/useUsage';
import { colors, font, radius, spacing } from '../theme';
import { T, type IconName } from './index';
import { haptic } from './haptics';
import { NavRow } from './kit';
import { initialsOf, SearchBar } from './premium';
import { useFeatureFlags } from '../featureFlags';
import { useInstallerJourney } from '../work/useInstallerJourney';
import { Pressable, Text } from './selectable';

type Tab = { href: Href; label: string; icon: IconName; show: boolean };

function Heading({ title }: { title: string }) {
  return <Text style={{ fontFamily: font.bold, fontSize: 12, letterSpacing: 0.6, color: colors.muted, marginTop: spacing.md, marginBottom: 4, textTransform: 'uppercase' }} maxFontSizeMultiplier={1.2}>{title}</Text>;
}

function Panel({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const access = useAccess();
  const insets = useSafeAreaInsets();
  const { usage, opened } = useUsage(me.id);
  const [query, setQuery] = useState('');

  const flags = useFeatureFlags();
  const journeyOn = useInstallerJourney(access);
  const sections = useMemo(() => withInstallerJourney(withoutSwitchedOff(sectionsFor(access, me), flags), access, journeyOn), [access, me, flags, journeyOn]);
  const main = useMemo(() => mainSections(sections, me), [sections, me]);
  const pinned = useMemo(() => {
    const by = new Map(sections.map((s) => [s.id, s]));
    return usage.pinned.map((id) => by.get(id)).filter((s): s is Section => !!s && !main.some((m) => m.id === s.id));
  }, [sections, usage.pinned, main]);
  const found = useMemo(() => searchSections(sections, query), [sections, query]);
  const groups = useMemo(() => groupSections(sections), [sections]);
  const searching = query.trim().length > 0;

  const tabs: Tab[] = [
    { href: '/', label: 'Home', icon: 'home-outline', show: true },
    { href: '/tasks', label: 'Tasks', icon: 'checkbox-outline', show: access.tasks },
    { href: '/orders', label: 'Orders', icon: 'receipt-outline', show: access.orderLists.length > 0 || access.marketing },
    { href: '/leads', label: 'Leads', icon: 'call-outline', show: access.websiteLeads || access.metaLeads },
    { href: '/inbox', label: 'Alerts', icon: 'notifications-outline', show: true },
    { href: '/me', label: 'Me', icon: 'person-circle-outline', show: true },
  ];

  const openTab = (t: Tab) => { haptic.light(); onClose(); router.navigate(t.href); };
  const openSection = (s: Section) => () => { haptic.light(); opened(s.id); onClose(); router.push(s.href); };
  const row = (s: Section, i: number, a: Section[]) => (
    <NavRow key={s.id} icon={s.icon as IconName} label={s.label} pinned={usage.pinned.includes(s.id)} onPress={openSection(s)} last={i === a.length - 1} />
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.card }}>
      <View style={{ paddingTop: insets.top + 14, paddingHorizontal: spacing.lg, paddingBottom: spacing.md, backgroundColor: colors.heroTop, gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontFamily: font.bold, fontSize: 15, color: colors.green }} maxFontSizeMultiplier={1}>{initialsOf(me.name) || '•'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: font.bold, fontSize: 17, color: colors.white }} numberOfLines={1} maxFontSizeMultiplier={1.2}>{me.name}</Text>
            <Text style={{ fontFamily: font.medium, fontSize: 12.5, color: colors.greenLime }} numberOfLines={1} maxFontSizeMultiplier={1.2}>{roleLine(me)}</Text>
          </View>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close menu" style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={26} color={colors.white} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {tabs.filter((t) => t.show).map((t) => (
            <Pressable key={t.label} onPress={() => openTab(t)} accessibilityRole="button" accessibilityLabel={t.label}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 18, backgroundColor: pressed ? colors.greenOnDark : 'rgba(255,255,255,0.14)' })}>
              <Ionicons name={t.icon} size={16} color={colors.white} />
              <Text style={{ fontFamily: font.medium, fontSize: 13, color: colors.white }} maxFontSizeMultiplier={1.2}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
        <SearchBar value={query} onChange={setQuery} placeholder={`Find a folder (${sections.length})`} />
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
        {searching ? (
          found.length ? <View style={{ marginTop: spacing.sm }}>{found.map(row)}</View> : (
            <T kind="small" style={{ marginTop: spacing.lg, textAlign: 'center' }}>Nothing by that name. Try a shorter word — you only see the folders your role can open.</T>
          )
        ) : (
          <>
            {main.length ? <><Heading title="Your main folders" />{main.map(row)}</> : null}
            {pinned.length ? <><Heading title="My shortcuts" />{pinned.map(row)}</> : null}
            {groups.map((g) => {
              const rest = g.items.filter((s) => !main.some((m) => m.id === s.id) && !pinned.some((p) => p.id === s.id));
              return rest.length ? <View key={g.id}><Heading title={g.title} />{rest.map(row)}</View> : null;
            })}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** The ☰ button. `onDark` for the green Home hero. */
export function MenuButton({ onDark }: { onDark?: boolean }) {
  const [open, setOpen] = useState(false);
  const { width } = useWindowDimensions();
  const panelWidth = Math.min(width * 0.86, 380);
  // Created once (useState, not a ref read during render).
  const [x] = useState(() => new Animated.Value(-panelWidth));
  const [shade] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!open) return;
    x.setValue(-panelWidth);
    shade.setValue(0);
    Animated.parallel([
      Animated.timing(x, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(shade, { toValue: 1, duration: 220, useNativeDriver: true }),
    ]).start();
  }, [open, panelWidth, x, shade]);

  const close = () => {
    Animated.parallel([
      Animated.timing(x, { toValue: -panelWidth, duration: 170, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
      Animated.timing(shade, { toValue: 0, duration: 170, useNativeDriver: true }),
    ]).start(() => setOpen(false));
  };

  return (
    <>
      <Pressable
        onPress={() => { haptic.light(); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel="Menu — every folder"
        hitSlop={8}
        style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md }}
      >
        <Ionicons name="menu" size={27} color={onDark ? colors.white : colors.ink} />
      </Pressable>
      <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={close}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <Animated.View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)', opacity: shade }}>
            <Pressable style={{ flex: 1 }} onPress={close} accessibilityRole="button" accessibilityLabel="Close menu" />
          </Animated.View>
          <Animated.View style={{ width: panelWidth, height: '100%', transform: [{ translateX: x }], borderTopRightRadius: 24, borderBottomRightRadius: 24, overflow: 'hidden' }}>
            <Panel onClose={close} />
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}
