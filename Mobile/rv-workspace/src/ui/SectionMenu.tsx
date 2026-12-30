/**
 * Home's way in to every section, arranged so nobody scrolls a long list:
 *   1. the team's MAIN folders (big tiles),
 *   2. my shortcuts (pinned + most used, kept on this phone),
 *   3. a Find box,
 *   4. everything, in groups that open and close.
 * Press and hold any section to pin or unpin it. What is listed comes from
 * lib/sections.ts, which only arranges what lib/roles.ts already allows.
 */
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { Me } from '../api/types';
import type { Access } from '../lib/roles';
import { groupSections, mainSections, searchSections, sectionsFor, withInstallerJourney, withoutSwitchedOff, shortcutsFor, type GroupId, type Section } from '../lib/sections';
import { useUsage } from '../lib/useUsage';
import { colors, font, radius, shadow, spacing } from '../theme';
import { Card, T, type IconName } from './index';
import { haptic } from './haptics';
import { NavRow } from './kit';
import { Illustrated, PressScale, SearchBar, SectionTitle } from './premium';
import { showToast } from './toast';
import { useFeatureFlags } from '../featureFlags';
import { useInstallerJourney } from '../work/useInstallerJourney';
import { Pressable, Text } from './selectable';

function Badge({ n }: { n: number }) {
  return (
    <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: font.bold, fontSize: 11, color: colors.white }} maxFontSizeMultiplier={1}>{n > 99 ? '99+' : n}</Text>
    </View>
  );
}

/** A big folder tile for one of the team's main sections. */
function Folder({ s, count, pinned, onPress, onLongPress }: { s: Section; count?: number; pinned: boolean; onPress: () => void; onLongPress: () => void }) {
  return (
    <View style={{ width: '48.5%' }}>
      <PressScale onPress={onPress} onLongPress={onLongPress} accessibilityLabel={count ? `${s.label}, ${count} waiting` : s.label} style={{ backgroundColor: colors.card, borderRadius: radius.lg, padding: 14, gap: 10, minHeight: 104, ...shadow.card }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={s.icon as IconName} size={22} color={colors.green} />
          </View>
          {count ? <Badge n={count} /> : pinned ? <Ionicons name="bookmark" size={15} color={colors.greenBright} /> : <Ionicons name="chevron-forward" size={16} color={colors.muted} />}
        </View>
        <Text style={{ fontFamily: font.bold, fontSize: 14.5, lineHeight: 19, color: colors.ink }} numberOfLines={2} maxFontSizeMultiplier={1.2}>{s.label}</Text>
      </PressScale>
    </View>
  );
}

function Shortcut({ s, count, onPress, onLongPress }: { s: Section; count?: number; onPress: () => void; onLongPress: () => void }) {
  return (
    <PressScale onPress={onPress} onLongPress={onLongPress} accessibilityLabel={count ? `${s.label}, ${count} waiting` : s.label} style={{ width: 86, alignItems: 'center', gap: 6 }}>
      <View style={{ width: 58, height: 58, borderRadius: 20, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', ...shadow.card }}>
        <Ionicons name={s.icon as IconName} size={24} color={colors.green} />
        {count ? <View style={{ position: 'absolute', top: -4, right: -6 }}><Badge n={count} /></View> : null}
      </View>
      <Text style={{ fontFamily: font.medium, fontSize: 11.5, lineHeight: 15, color: colors.ink2, textAlign: 'center' }} numberOfLines={2} maxFontSizeMultiplier={1.15}>{s.label}</Text>
    </PressScale>
  );
}

export function SectionMenu({ access, me, counts = {} }: { access: Access; me: Me; counts?: Record<string, number | undefined> }) {
  const { usage, opened, pin } = useUsage(me.id);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<GroupId | null>(null);

  const flags = useFeatureFlags();
  const journeyOn = useInstallerJourney(access);
  const sections = useMemo(() => withInstallerJourney(withoutSwitchedOff(sectionsFor(access, me), flags), access, journeyOn), [access, me, flags, journeyOn]);
  const main = useMemo(() => mainSections(sections, me), [sections, me]);
  const mainIds = useMemo(() => main.map((s) => s.id), [main]);
  const shortcuts = useMemo(() => shortcutsFor(sections, usage, mainIds), [sections, usage, mainIds]);
  const found = useMemo(() => searchSections(sections, query), [sections, query]);
  const groups = useMemo(() => groupSections(sections), [sections]);
  const searching = query.trim().length > 0;

  const go = (s: Section) => () => { opened(s.id); router.push(s.href); };
  const hold = (s: Section) => () => {
    const was = usage.pinned.includes(s.id);
    if (!was && usage.pinned.length >= 8) {
      showToast({ text: 'Shortcuts are full. Press and hold one to remove it first.', tone: 'bad' });
      return;
    }
    haptic.light();
    pin(s.id);
    showToast({ text: was ? `Removed “${s.label}” from My shortcuts` : `Added “${s.label}” to My shortcuts`, icon: was ? 'bookmark-outline' : 'bookmark' });
  };
  const row = (s: Section, i: number, a: Section[]) => (
    <NavRow key={s.id} icon={s.icon as IconName} label={s.label} hint={s.hint} count={counts[s.id]} pinned={usage.pinned.includes(s.id)} onPress={go(s)} onLongPress={hold(s)} last={i === a.length - 1} />
  );

  return (
    <View style={{ gap: spacing.md }}>
      {main.length ? (
        <View style={{ gap: spacing.sm }}>
          <SectionTitle title="Your main sections" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
            {main.map((s) => <Folder key={s.id} s={s} count={counts[s.id]} pinned={usage.pinned.includes(s.id)} onPress={go(s)} onLongPress={hold(s)} />)}
          </View>
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <SectionTitle title="My shortcuts" />
        {shortcuts.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 6, paddingRight: spacing.lg }} style={{ marginRight: -spacing.lg, flexGrow: 0 }}>
            {shortcuts.map((s) => <Shortcut key={s.id} s={s} count={counts[s.id]} onPress={go(s)} onLongPress={hold(s)} />)}
          </ScrollView>
        ) : (
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="bookmark-outline" size={20} color={colors.green} />
            <T kind="small" style={{ flex: 1 }}>Press and hold any section to keep it here. The ones you open most will show here too.</T>
          </Card>
        )}
      </View>

      <View style={{ gap: spacing.sm }}>
        <SectionTitle title="All sections" count={sections.length} />
        <SearchBar value={query} onChange={setQuery} placeholder="Find a section" />
        {searching ? (
          found.length ? (
            <Card style={{ paddingVertical: 2 }}>{found.map(row)}</Card>
          ) : (
            <Card style={{ padding: 0 }}>
              <Illustrated icon="search-outline" title="Nothing by that name" hint="Try a shorter word. You only see the sections your role can open." />
            </Card>
          )
        ) : (
          groups.map((g) => {
            const isOpen = open === g.id;
            const waiting = g.items.reduce((n, s) => n + (counts[s.id] ?? 0), 0);
            return (
              <Card key={g.id} style={{ paddingVertical: 2 }}>
                <Pressable
                  onPress={() => { haptic.light(); setOpen(isOpen ? null : g.id); }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isOpen }}
                  accessibilityLabel={`${g.title}, ${g.items.length} sections`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 12, paddingHorizontal: 4 }}
                >
                  <View style={{ width: 38, height: 38, borderRadius: 13, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={g.icon as IconName} size={19} color={colors.white} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{g.title}</T>
                    <T kind="caption" numberOfLines={1}>{g.items.map((s) => s.label).join(' · ')}</T>
                  </View>
                  {waiting ? <Badge n={waiting} /> : null}
                  <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
                </Pressable>
                {isOpen ? <View style={{ borderTopWidth: 1, borderTopColor: colors.line }}>{g.items.map(row)}</View> : null}
              </Card>
            );
          })
        )}
      </View>
    </View>
  );
}
