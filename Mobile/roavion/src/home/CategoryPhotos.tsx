/**
 * "Shop by Category" (owner's final mockup, 2026-12-13): a sideways row of
 * photo tiles — the category's own photo on top, its name under it on a soft
 * grey card. Live categories; See all opens the Shop tab.
 */
import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SizedImage } from '../media/SizedImage';
import type { Category } from '../api/catalogue';
import { colors, elevation, font, fs, radius, spacing } from '../theme';
import { PressScale, SectionHeader, Shimmer } from '../ui';
import { Text } from '../ui/selectable';

const W = 104;
const PHOTO_H = 78;
const LABEL_H = 40;

function CategoryPhotos({ categories, loading }: { categories: Category[]; loading?: boolean }) {
  const router = useRouter();
  const withPhotos = categories.filter((c) => !!c.image);
  if (!loading && !withPhotos.length) return null;
  return (
    <View style={s.section}>
      <SectionHeader title="Shop by Category" actionLabel="See all" onAction={() => router.push('/(tabs)/shop')} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row}>
        {loading
          ? [0, 1, 2].map((i) => <Shimmer key={i} width={W} height={PHOTO_H + LABEL_H} radius={radius.lg} />)
          : withPhotos.map((c) => (
              <PressScale
                key={c.id}
                onPress={() => router.push(`/category/${c.slug}`)}
                haptic="selection"
                scaleTo={0.96}
                style={s.tile}
                accessibilityRole="button"
                accessibilityLabel={c.name}
              >
                <SizedImage uri={c.image} size={W} style={s.photo} contentFit="cover" cachePolicy="memory-disk" transition={200} recyclingKey={c.id} />
                <View style={s.labelBox}>
                  <Text style={s.label} numberOfLines={2}>{c.name}</Text>
                </View>
              </PressScale>
            ))}
      </ScrollView>
    </View>
  );
}

export default memo(CategoryPhotos);

const s = StyleSheet.create({
  section: { marginTop: spacing.xl },
  row: { flexDirection: 'row', gap: spacing.sm + 2, paddingHorizontal: spacing.lg, paddingBottom: 6 },
  tile: { width: W, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.searchFill, ...elevation.e1 },
  photo: { width: W, height: PHOTO_H, backgroundColor: colors.carbon },
  labelBox: { height: LABEL_H, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: font.semibold, fontSize: fs(12), lineHeight: fs(15), color: colors.ink, textAlign: 'center' },
});
