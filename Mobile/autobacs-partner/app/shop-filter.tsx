/** Pick one category, brand, vehicle or sort order for the shop list. */
import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../src/api';
import { shop, type FilterKind, type Picked, type ShopSort } from '../src/shop';
import { setFilters, shopKeys, useFilters } from '../src/shop/hooks';
import { SORTS } from '../src/shop/words';
import { colors, spacing } from '../src/theme';
import { EmptyState, ErrorState, Field, Screen, SkeletonList, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

const TITLES: Record<FilterKind, string> = { category: 'Category', brand: 'Brand', vehicle: 'Vehicle' };

export default function ShopFilter() {
  const { kind } = useLocalSearchParams<{ kind: string }>();
  return kind === 'category' || kind === 'brand' || kind === 'vehicle' ? <Pick kind={kind} /> : <Sort />;
}

function Sort() {
  const { sort } = useFilters();
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Sort by' }} />
      {SORTS.map((s) => <Option key={s.value} label={s.label} on={s.value === sort} onPress={() => { setFilters({ sort: s.value as ShopSort }); router.back(); }} />)}
    </Screen>
  );
}

function Pick({ kind }: { kind: FilterKind }) {
  const now = useFilters()[kind];
  const [text, setText] = useState('');
  const q = useQuery({ queryKey: shopKeys.options(kind), queryFn: () => shop.options(kind), staleTime: 30 * 60_000 });
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (q.data ?? []).filter((o) => words.every((w) => o.label.toLowerCase().includes(w)));
  const choose = (v: Picked | null) => { setFilters({ [kind]: v }); router.back(); };
  return (
    <Screen scroll={false}>
      <Stack.Screen options={{ title: TITLES[kind] }} />
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
        <Field label="Find" value={text} onChangeText={setText} placeholder="Type to search" autoCorrect={false} />
        <Option label="All" on={!now} onPress={() => choose(null)} />
      </View>
      {q.isPending ? <SkeletonList /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <FlatList
          data={shown}
          keyExtractor={(o) => o.value}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl }}
          renderItem={({ item }) => <Option label={item.label} on={item.value === now?.value} onPress={() => choose(item)} />}
          ListEmptyComponent={<EmptyState icon="search" title="Nothing matches" />}
        />
      )}
    </Screen>
  );
}

function Option({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderBottomWidth: 1, borderBottomColor: colors.line }}>
      <T style={{ flex: 1 }}>{label}</T>
      {on ? <Ionicons name="checkmark" size={20} color={colors.green} /> : null}
    </Pressable>
  );
}
