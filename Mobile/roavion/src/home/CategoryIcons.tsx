/**
 * Category shortcuts riding the bottom of the green header (owner's final
 * mockup, 2026-12-13): a row of white tiles, each with a green line icon and
 * the category name under it.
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


const TILE = 66;

function CategoryIcons({ categories, loading }: { categories: Category[]; loading?: boolean }) {
  const router = useRouter();
  if (loading) {
    return (
      <View style={[s.row, { paddingHorizontal: spacing.lg }]}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={s.item}>
            <Shimmer width={TILE} height={TILE - 8} radius={radius.lg} />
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
            <MaterialCommunityIcons name={iconForCategory(c) as keyof typeof MaterialCommunityIcons.glyphMap} size={30} color={colors.green} />
          </View>
          <Text style={s.label} numberOfLines={2}>{c.name}</Text>
        </PressScale>
      ))}
    </ScrollView>
  );
}

export default memo(CategoryIcons);

const s = StyleSheet.create({
  wrap: { marginTop: spacing.lg },
  row: { flexDirection: 'row', gap: spacing.sm + 2, paddingHorizontal: spacing.lg, paddingTop: 2, paddingBottom: 6 },
  item: { width: TILE + 8, alignItems: 'center' },
  tile: {
    width: TILE,
    height: TILE - 8,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.e2,
  },
  label: { marginTop: 6, fontFamily: font.medium, fontSize: fs(12), lineHeight: fs(15), color: colors.ink, textAlign: 'center' },
});
