/**
 * Find an installer: a map of India with a green pin per Autobacs fitting
 * partner, a search box, and the list under the map. Tapping a pin (or a row)
 * shows a card with Directions (Google Maps), Call, WhatsApp and Details.
 * Same data as the website's /installers page.
 */
import { useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, Linking, RefreshControl, StyleSheet, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { fetchArea, fetchInstallers } from '../../src/api/installers';
import InstallerMap, { type InstallerMapHandle } from '../../src/installers/InstallerMap';
import {
  areaFromInstallers, citiesOf, distanceKm, filterInstallers, formatKm, fullAddress, inPlace, nearestFirst, statesOf,
  telHref, whatsappHref, type Area, type Installer,
} from '../../src/installers/rules';
import { elevation, colors, font, fs, radius, spacing } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, PressScale, Sheet } from '../../src/ui';
import { WHATSAPP_URL } from '../../src/support';
import { FeatureScreen } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

const open = (url: string | null) => {
  if (url) Linking.openURL(url).catch(() => {});
};

function InstallersScreenContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const map = useRef<InstallerMapHandle>(null);
  const list = useRef<FlatList<Installer>>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);

  const q = useQuery({ queryKey: ['installers'], queryFn: ({ signal }) => fetchInstallers(signal), staleTime: 10 * 60_000 });
  const all = useMemo(() => q.data ?? [], [q.data]);
  const [state, setState] = useState('');
  const [city, setCity] = useState('');
  const [chooser, setChooser] = useState<'state' | 'city' | null>(null);
  const [areaText, setAreaText] = useState('');
  const [area, setArea] = useState<Area | null>(null);
  const [areaStatus, setAreaStatus] = useState<'idle' | 'finding' | 'notfound' | 'error'>('idle');
  /** Only the latest area search may answer. */
  const areaRun = useRef(0);

  const matching = useMemo(() => filterInstallers(inPlace(all, state, city), query), [all, state, city, query]);
  const shown = useMemo(() => (area ? nearestFirst(matching, area) : matching), [matching, area]);
  // From `matching`, not `shown`: re-ordering the list must not redraw the map.
  const points = useMemo(() => matching.map(({ slug, name, lat, lng }) => ({ slug, name, lat, lng })), [matching]);
  const options = chooser === 'state' ? statesOf(all) : citiesOf(all, state);
  const filtered = !!(state || city || query || area);

  const dropArea = () => {
    areaRun.current += 1;
    setArea(null);
    setAreaStatus('idle');
  };
  const clearAll = () => {
    dropArea();
    setAreaText('');
    setState('');
    setCity('');
    setQuery('');
    setPicked(null);
  };
  const choose = (value: string) => {
    if (chooser === 'state') { setState(value); setCity(''); } else setCity(value);
    dropArea();
    setPicked(null);
    setChooser(null);
  };
  const findArea = async () => {
    const text = areaText.trim();
    if (text.length < 2 || areaStatus === 'finding') return;
    Keyboard.dismiss();
    const run = areaRun.current + 1;
    areaRun.current = run;
    setState('');
    setCity('');
    setQuery('');
    setPicked(null);
    const known = areaFromInstallers(all, text);
    if (known) { setArea(known); setAreaStatus('idle'); return; }
    setArea(null);
    setAreaStatus('finding');
    try {
      const found = await fetchArea(text);
      if (areaRun.current !== run) return;
      setArea(found);
      setAreaStatus(found ? 'idle' : 'notfound');
    } catch {
      if (areaRun.current === run) setAreaStatus('error');
    }
  };
  const current = picked ? shown.find((it) => it.slug === picked) ?? null : null;

  const pickFromList = (it: Installer) => {
    setPicked(it.slug);
    map.current?.focus(it.slug);
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };

  if (q.isPending) return <View style={s.screen}><ListSkeleton /></View>;
  if (q.isError && !all.length) return <View style={s.screen}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;
  if (!all.length) {
    return (
      <View style={s.screen}>
        <EmptyState
          icon="location-outline"
          title="Installers coming soon"
          body="We are adding fitting partners across India. Message us and we will find one near you."
          action={{ label: 'WhatsApp us', onPress: () => open(WHATSAPP_URL) }}
        />
      </View>
    );
  }

  return (
    <FlatList
      ref={list}
      style={s.screen}
      data={shown}
      keyExtractor={(it) => it.slug}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.green} />}
      ListHeaderComponent={
        <View>
          <View style={[s.searchWrap, s.areaWrap]}>
            <Ionicons name="location-outline" size={18} color={colors.green} />
            <TextInput
              value={areaText}
              onChangeText={(t) => { setAreaText(t); if (areaStatus !== 'finding') setAreaStatus('idle'); }}
              onSubmitEditing={() => void findArea()}
              placeholder="Your area or PIN, e.g. Kakkanad or 682030"
              placeholderTextColor={colors.muted}
              style={s.search}
              returnKeyType="go"
              autoCorrect={false}
              maxLength={100}
              accessibilityLabel="Enter area"
            />
            <PremiumButton
              label={areaStatus === 'finding' ? 'Finding…' : 'Go'}
              variant="green"
              size="sm"
              onPress={() => void findArea()}
              disabled={areaStatus === 'finding' || areaText.trim().length < 2}
            />
          </View>
          {areaStatus === 'notfound' || areaStatus === 'error' ? (
            <Text style={s.areaNote} accessibilityLiveRegion="polite">
              {areaStatus === 'notfound'
                ? `Couldn't find “${areaText.trim()}”. Try a nearby town or the PIN code.`
                : "The map search isn't answering right now. Try again in a moment."}
            </Text>
          ) : null}
          <View style={s.selects}>
            <Select label={state || 'All states'} on={!!state} name="State" onPress={() => setChooser('state')} />
            <Select label={city || 'All cities'} on={!!city} name="City" onPress={() => setChooser('city')} />
          </View>
          <View style={s.searchWrap}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput
              value={query}
              onChangeText={(t) => { setQuery(t); setPicked(null); if (area) dropArea(); }}
              placeholder="City, pincode or installer name"
              placeholderTextColor={colors.muted}
              style={s.search}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Search installers"
            />
            {query ? (
              <PressScale onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={18} color={colors.muted} />
              </PressScale>
            ) : null}
          </View>
          <View style={s.mapBox}>
            <InstallerMap ref={map} points={points} onPick={setPicked} center={area} />
          </View>
          {current ? <PickedCard it={current} onClose={() => { setPicked(null); map.current?.clear(); }} onDetails={() => router.push(`/installers/${current.slug}`)} /> : null}
          <View style={s.countRow}>
            <Text style={s.count}>
              {area
                ? `Nearest to ${area.label} first · ${shown.length} ${shown.length === 1 ? 'installer' : 'installers'}`
                : `${shown.length} of ${all.length} ${all.length === 1 ? 'installer' : 'installers'}`}
            </Text>
            {filtered ? (
              <PressScale onPress={clearAll} haptic="selection" hitSlop={10} accessibilityLabel="Clear and show all installers">
                <Text style={s.clear}>Clear</Text>
              </PressScale>
            ) : null}
          </View>
          {!shown.length ? (
            <Text style={s.none}>{query ? `No installer matches “${query}”. Try a city name or the first digits of a pincode.` : 'No installer matches yet.'}</Text>
          ) : null}
          <Sheet visible={chooser !== null} onClose={() => setChooser(null)} title={chooser === 'city' ? 'City' : 'State'}>
            {['', ...options].map((name) => {
              const on = (chooser === 'city' ? city : state) === name;
              return (
                <PressScale key={name || 'all'} onPress={() => choose(name)} haptic="selection" scaleTo={0.99} style={s.choice} accessibilityRole="button" accessibilityState={{ selected: on }}>
                  <Text style={[s.choiceText, on && s.choiceOn]}>{name || (chooser === 'city' ? 'All cities' : 'All states')}</Text>
                  {on ? <Ionicons name="checkmark" size={18} color={colors.green} /> : null}
                </PressScale>
              );
            })}
          </Sheet>
        </View>
      }
      renderItem={({ item }) => (
        <View style={[s.row, item.slug === picked && s.rowOn]}>
          <PressScale onPress={() => pickFromList(item)} style={s.rowMain} accessibilityLabel={`${item.name}, ${item.city}. Show on map`}>
            <View style={s.rowPin}><Ionicons name="location" size={20} color={colors.green} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.rowName} numberOfLines={1}>{item.name}</Text>
              <Text style={s.rowSub} numberOfLines={1}>{[item.city, item.state].filter(Boolean).join(', ')}</Text>
            </View>
            {area ? <Text style={s.km}>{formatKm(distanceKm(area, item))}</Text> : null}
          </PressScale>
          <PressScale onPress={() => router.push(`/installers/${item.slug}`)} hitSlop={8} style={s.rowGo} accessibilityLabel={`Details for ${item.name}`}>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </PressScale>
        </View>
      )}
    />
  );
}

function Select({ name, label, on, onPress }: { name: string; label: string; on: boolean; onPress: () => void }) {
  return (
    <PressScale onPress={onPress} haptic="selection" style={[s.select, on && s.selectOn]} accessibilityRole="button" accessibilityLabel={`${name}: ${label}`}>
      <Text style={[s.selectText, on && s.choiceOn]} numberOfLines={1}>{label}</Text>
      <Ionicons name="chevron-down" size={16} color={on ? colors.green : colors.muted} />
    </PressScale>
  );
}

function PickedCard({ it, onClose, onDetails }: { it: Installer; onClose: () => void; onDetails: () => void }) {
  const tel = telHref(it.phone);
  const wa = whatsappHref(it.whatsapp || it.phone, it.name);
  return (
    <View style={s.card}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Text style={s.cardName}>{it.name}</Text>
          <Text style={s.cardAddr}>{fullAddress(it)}</Text>
          {it.services.length ? <Text style={s.cardSvc} numberOfLines={1}>{it.services.slice(0, 3).join(' · ')}</Text> : null}
        </View>
        <PressScale onPress={onClose} hitSlop={10} accessibilityLabel="Close">
          <Ionicons name="close" size={20} color={colors.muted} />
        </PressScale>
      </View>
      <PremiumButton label="Directions" variant="green" size="sm" icon="navigate-outline" onPress={() => open(it.directionsUrl)} full style={{ marginTop: spacing.xs }} />
      {tel || wa ? (
        <View style={s.actions}>
          {tel ? <PremiumButton label="Call" variant="outline" size="sm" icon="call-outline" onPress={() => open(tel)} style={{ flex: 1 }} /> : null}
          {wa ? <PremiumButton label="WhatsApp" variant="outline" size="sm" icon="logo-whatsapp" onPress={() => open(wa)} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
      <PremiumButton label="View details" variant="ghost" size="sm" iconRight="chevron-forward" onPress={onDetails} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, margin: spacing.lg, marginBottom: spacing.md,
    paddingHorizontal: spacing.lg, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line,
  },
  search: { flex: 1, paddingVertical: spacing.md, fontFamily: font.regular, fontSize: fs(15), color: colors.ink },
  mapBox: { height: 340, marginHorizontal: spacing.lg, borderRadius: radius.xl, overflow: 'hidden' },
  card: {
    marginHorizontal: spacing.lg, marginTop: spacing.md, padding: spacing.md, gap: spacing.sm,
    borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.green,
  },
  cardName: { fontFamily: font.heading, fontSize: fs(16), color: colors.ink },
  cardAddr: { fontFamily: font.regular, fontSize: fs(13), color: colors.muted, marginTop: 2 },
  cardSvc: { fontFamily: font.medium, fontSize: fs(12), color: colors.green, marginTop: 4 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  areaWrap: { marginBottom: 0, paddingRight: 6 },
  areaNote: { fontFamily: font.regular, fontSize: fs(13), color: colors.ink2, marginHorizontal: spacing.lg, marginTop: spacing.sm },
  selects: { flexDirection: 'row', gap: spacing.sm, marginHorizontal: spacing.lg, marginTop: spacing.md, marginBottom: -spacing.xs },
  select: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, minHeight: 44,
    paddingHorizontal: spacing.lg, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line,
  },
  selectOn: { borderColor: colors.green },
  selectText: { flex: 1, fontFamily: font.medium, fontSize: fs(14), color: colors.ink },
  choice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  choiceText: { fontFamily: font.regular, fontSize: fs(15), color: colors.ink },
  choiceOn: { fontFamily: font.semibold, color: colors.green },
  countRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginHorizontal: spacing.lg, marginTop: spacing.lg, marginBottom: spacing.sm },
  count: { flex: 1, fontFamily: font.semibold, fontSize: fs(13), color: colors.muted },
  clear: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  km: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  none: { fontFamily: font.regular, fontSize: fs(14), color: colors.muted, marginHorizontal: spacing.lg },
  row: {
    flexDirection: 'row', alignItems: 'center', marginHorizontal: spacing.lg, marginBottom: spacing.md,
    borderRadius: radius.xl, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.card, ...elevation.card,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  rowPin: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  rowGo: { paddingVertical: spacing.md, paddingHorizontal: spacing.md },
  rowOn: { borderColor: colors.green },
  rowName: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  rowSub: { fontFamily: font.regular, fontSize: fs(13), color: colors.muted, marginTop: 2 },
});

/** Feature switch "The installer finder" (Developer head, staff panel → Feature switches). */
export default function InstallersScreen() {
  return <FeatureScreen feature="installers" name="The installer finder"><InstallersScreenContent /></FeatureScreen>;
}
