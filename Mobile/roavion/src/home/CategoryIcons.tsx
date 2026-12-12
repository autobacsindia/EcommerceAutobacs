/**
 * Category shortcuts under the hero (owner's premium mockup, 2026-12-11): a
 * row of soft green tiles, each with a line icon and the category name.
 * Live categories, scrolls sideways; an unknown category gets a generic icon.
 */
import { memo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { Category } from '../api/catalogue';
import { colors, elevation, font, fs, radius, spacing } from '../theme';
import { PressScale, Shimmer } from '../ui';
import { iconForCategory } from './rules';


const TILE = 80;

function CategoryIcons({ categories, loading }: { categories: Category[]; loading?: boolean }) {
  const router = useRouter();
  if (loading) {
    return (
      <View style={[s.row, { paddingHorizontal: spacing.lg }]}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={s.item}>
            <Shimmer width={TILE} height={TILE - 14} radius={radius.lg} />
            <Shimmer width={56} height={10} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>
    );
  }
  if (!categories.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row} style={s.wrap}>
      {categories.map((c) => (
        <PressScale
          key={c.id}
          onPress={() => router.push(`/category/${c.slug}`)}
          haptic="selection"
          scaleTo={0.94}
          style={s.item}
          accessibilityRole="button"
          accessibilityLabel={c.name}
        >
          <View style={s.tile}>
            <MaterialCommunityIcons name={iconForCategory(c) as keyof typeof MaterialCommunityIcons.glyphMap} size={34} color={colors.green} />
          </View>
          <Text style={s.label} numberOfLines={2}>{c.name}</Text>
        </PressScale>
      ))}
    </ScrollView>
  );
}

export default memo(CategoryIcons);

const s = StyleSheet.create({
  wrap: { marginTop: spacing.xl },
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 4 },
  item: { width: TILE, alignItems: 'center' },
  tile: {
    width: TILE,
    height: TILE - 14,
    borderRadius: radius.lg,
    backgroundColor: colors.greenFaint,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.e1,
  },
  label: { marginTop: 8, fontFamily: font.medium, fontSize: fs(12), lineHeight: fs(15), color: colors.ink, textAlign: 'center' },
});
