/**
 * Category shortcuts riding the bottom of the green header (owner's final
 * mockup, 2026-12-13): a row of white tiles, each with a green line icon and
 * the category name under it.
 * Live categories, scrolls sideways; an unknown category gets a generic icon.
 */
import { memo } from 'react';
import { PixelRatio, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { Category } from '../api/catalogue';
import { colors, elevation, font, fs, radius, spacing } from '../theme';
import { PressScale, Shimmer } from '../ui';
import { iconForCategory } from './rules';
import { Text } from '../ui/selectable';


const TILE = 60;

function CategoryIcons({ categories, loading }: { categories: Category[]; loading?: boolean }) {
  const router = useRouter();
  if (loading) {
    return (
      <View style={[s.row, { paddingHorizontal: spacing.lg - 10 }]}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={s.item}>
            <Shimmer width={TILE} height={TILE - 6} radius={radius.lg} />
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
            <MaterialCommunityIcons name={iconForCategory(c) as keyof typeof MaterialCommunityIcons.glyphMap} size={26} color={colors.green} />
          </View>
          <Text style={s.label} numberOfLines={2}>{c.name}</Text>
        </PressScale>
      ))}
    </ScrollView>
  );
}

export default memo(CategoryIcons);

// Wide enough for "Accessories" on one line, also when the phone's text is set large.
const ITEM = Math.max(TILE + 20, Math.ceil(fs(68) * PixelRatio.getFontScale()));

const s = StyleSheet.create({
  wrap: { marginTop: spacing.md },
  // Items are wider than their tile, so the row starts that much earlier.
  row: { flexDirection: 'row', paddingHorizontal: Math.max(0, spacing.lg - (ITEM - TILE) / 2), paddingTop: 2, paddingBottom: 6 },
  item: { width: ITEM, alignItems: 'center' },
  tile: {
    width: TILE,
    height: TILE - 6,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.e2,
  },
  label: { marginTop: 6, fontFamily: font.medium, fontSize: fs(11.5), lineHeight: fs(14), color: colors.ink, textAlign: 'center' },
});
