/**
 * One installer: contacts, address, opening hours, services and brands, and a
 * small map. Directions open Google Maps; Call and WhatsApp open the phone's apps.
 */
import { useMemo } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { fetchInstaller } from '../../src/api/installers';
import { ApiError } from '../../src/api/client';
import InstallerMap from '../../src/installers/InstallerMap';
import { formatPhone, fullAddress, telHref, weekHours, whatsappHref } from '../../src/installers/rules';
import { colors, font, fs, radius, spacing } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

const open = (url: string | null) => {
  if (url) Linking.openURL(url).catch(() => {});
};

function InstallerDetailScreenContent() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const q = useQuery({
    queryKey: ['installer', slug],
    enabled: !!slug,
    queryFn: ({ signal }) => fetchInstaller(String(slug), signal),
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 1,
  });
  const it = q.data ?? null;
  const points = useMemo(() => (it ? [{ slug: it.slug, name: it.name, lat: it.lat, lng: it.lng }] : []), [it]);

  if (q.isPending) return <View style={s.screen}><ListSkeleton rows={3} /></View>;
  if ((q.isError && q.error instanceof ApiError && q.error.status === 404) || (!q.isError && !it)) {
    return (
      <View style={s.screen}>
        <EmptyState icon="location-outline" title="Installer not found" body="This installer is no longer listed." action={{ label: 'See all installers', onPress: () => router.replace('/installers') }} />
      </View>
    );
  }
  if (q.isError || !it) return <View style={s.screen}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;

  const tel = telHref(it.phone);
  const wa = whatsappHref(it.whatsapp || it.phone, it.name);
  const hours = weekHours(it.openingHours);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl, gap: spacing.lg }}>
      <Stack.Screen options={{ title: it.city || 'Installer' }} />
      <View>
        <Text style={s.title}>{it.name}</Text>
        <Text style={s.sub}>Autobacs fitting partner · {[it.city, it.state].filter(Boolean).join(', ')}</Text>
      </View>

      <View style={s.actions}>
        <PremiumButton label="Directions" variant="green" icon="navigate-outline" onPress={() => open(it.directionsUrl)} full />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {tel ? <PremiumButton label="Call" variant="outline" icon="call-outline" onPress={() => open(tel)} style={{ flex: 1 }} /> : null}
          {wa ? <PremiumButton label="WhatsApp" variant="outline" icon="logo-whatsapp" onPress={() => open(wa)} style={{ flex: 1 }} /> : null}
        </View>
      </View>

      <View style={s.mapBox}>
        <InstallerMap points={points} single />
      </View>

      <View style={s.card}>
        <Fact label="Address" value={fullAddress(it)} />
        {it.phone ? <Fact label="Phone" value={formatPhone(it.phone)} onPress={() => open(tel)} /> : null}
        {it.whatsapp ? <Fact label="WhatsApp" value={formatPhone(it.whatsapp)} onPress={() => open(wa)} /> : null}
        {it.email ? <Fact label="Email" value={it.email} onPress={() => open(`mailto:${it.email}`)} /> : null}
        <Fact label="Map" value="Open in Google Maps" onPress={() => open(it.mapsUrl)} />
      </View>

      {it.description ? (
        <View style={s.card}>
          <Text style={s.h}>About</Text>
          <Text style={s.body}>{it.description}</Text>
        </View>
      ) : null}

      {it.services.length || it.brands.length ? (
        <View style={s.card}>
          {it.services.length ? <><Text style={s.h}>Services</Text><Tags items={it.services} /></> : null}
          {it.brands.length ? <><Text style={[s.h, it.services.length ? { marginTop: spacing.md } : null]}>Brands fitted</Text><Tags items={it.brands} /></> : null}
        </View>
      ) : null}

      <View style={s.card}>
        <Text style={s.h}>Opening hours</Text>
        {hours.map((h) => (
          <View key={h.day} style={s.hourRow}>
            <Text style={s.body}>{h.day}</Text>
            <Text style={[s.body, h.text === 'Closed' && { color: colors.muted }]}>{h.text}</Text>
          </View>
        ))}
        {it.hoursNote ? <Text style={[s.body, { color: colors.muted, marginTop: spacing.xs }]}>{it.hoursNote}</Text> : null}
      </View>

      {it.photos.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {it.photos.map((p) => (
            <Image key={p.url} source={{ uri: p.url }} style={s.photo} contentFit="cover" accessibilityLabel={p.alt || it.name} />
          ))}
        </ScrollView>
      ) : null}
    </ScrollView>
  );
}

function Fact({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <View style={s.fact}>
      <Text style={s.factLabel}>{label}</Text>
      <Text style={[s.body, { flex: 1 }, onPress && { color: colors.green }]} onPress={onPress} accessibilityRole={onPress ? 'link' : 'text'}>
        {value}
      </Text>
    </View>
  );
}

function Tags({ items }: { items: string[] }) {
  return (
    <View style={s.tags}>
      {items.map((t) => (
        <Text key={t} style={s.tag}>{t}</Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  title: { fontFamily: font.heading, fontSize: fs(22), color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: fs(14), color: colors.muted, marginTop: spacing.xs },
  actions: { gap: spacing.sm },
  mapBox: { height: 220, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  card: { padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, gap: spacing.xs },
  h: { fontFamily: font.semibold, fontSize: fs(12), color: colors.green, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: spacing.xs },
  body: { fontFamily: font.regular, fontSize: fs(14), color: colors.ink, lineHeight: fs(20) },
  fact: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.xs },
  factLabel: { width: 78, fontFamily: font.medium, fontSize: fs(13), color: colors.muted, lineHeight: fs(20) },
  hourRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  tag: {
    fontFamily: font.medium, fontSize: fs(12), color: colors.green, backgroundColor: colors.greenSoft,
    paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.pill, overflow: 'hidden',
  },
  photo: { width: 220, height: 150, borderRadius: radius.md, backgroundColor: colors.card },
});

/** Feature switch "The installer finder" (Developer head, staff panel → Feature switches). */
export default function InstallerDetailScreen() {
  return <FeatureScreen feature="installers" name="The installer finder"><InstallerDetailScreenContent /></FeatureScreen>;
}
