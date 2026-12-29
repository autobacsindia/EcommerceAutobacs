/**
 * Categories (RV web: /team/marketing/categories → admin/categories and /[hubId]).
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET /categories/admin/all      the whole two-level tree (hubs → subcategories), with product counts
 * The tree is small and comes in one answer (as on RV web), so search is on
 * the phone. Tapping a category opens its form (marketing/category-edit); its
 * products button opens the product list for it, subcategories included.
 * Delete is the admin's; the hubs' order is set by number in the form.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type CategoryRow } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { idOf } from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { Empty, ListSkeleton } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function Row({ c, sub }: { c: CategoryRow; sub?: boolean }) {
  const count = (sub ? c.productCount : c.totalProductCount ?? c.productCount) ?? 0;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line }}>
      <Pressable
        onPress={() => router.push({ pathname: '/marketing/category-edit', params: { id: c._id } })}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${c.name}`}
        style={({ pressed }) => [{ flex: 1, paddingVertical: 10, paddingLeft: sub ? spacing.lg : 0, gap: 4 }, pressed && { backgroundColor: colors.bg }]}
      >
        <T kind={sub ? 'body' : 'bodyBold'}>{c.name}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {c.isActive === false ? <Chip label="Off" tone="grey" /> : null}
          {!sub && c.isFeatured ? <Chip label="Featured" tone="ok" /> : null}
          <Chip label={`${count} live product${count === 1 ? '' : 's'}`} tone="grey" />
        </View>
      </Pressable>
      <Pressable
        onPress={() => router.push({ pathname: '/marketing/products', params: { category: c._id, categoryName: c.name } })}
        accessibilityRole="button"
        accessibilityLabel={`View products in ${c.name}`}
        hitSlop={6}
        style={({ pressed }) => [{ paddingVertical: 10 }, pressed && { opacity: 0.6 }]}
      >
        <T kind="small" style={{ color: colors.green }}>Products</T>
      </Pressable>
    </View>
  );
}

export default function Categories() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const query = useQuery({ queryKey: [...CATALOGUE_KEYS.categories, 'tree'], queryFn: () => catalogueApi.categories(true) });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.categories }));
  const state = loaded(query);
  const term = text.trim().toLowerCase();
  const tree = useMemo(() => {
    const rows = state.kind === 'ready' ? state.data : [];
    const hubs = rows.filter((c) => !idOf(c.parent ?? null)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
    const kids = (hub: string) => rows.filter((c) => idOf(c.parent ?? null) === hub).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
    return hubs
      .map((h) => ({ hub: h, subs: kids(h._id) }))
      .map(({ hub, subs }) => {
        if (!term) return { hub, subs };
        const hit = (c: CategoryRow) => `${c.name} ${c.slug}`.toLowerCase().includes(term);
        return { hub, subs: hit(hub) ? subs : subs.filter(hit), show: hit(hub) || subs.some(hit) };
      })
      .filter((g) => !term || ('show' in g && g.show));
  }, [state, term]);

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Categories' }} />
      <Button label="New category" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/category-edit')} />
      <Field label="Search" placeholder="Category name" value={text} onChangeText={setText} autoCorrect={false} />
      {query.error && state.kind === 'ready' ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(query.error)} Showing what was loaded.</T> : null}
      {state.kind === 'loading' ? <ListSkeleton /> : null}
      {state.kind === 'failed' ? <ErrorState message={errorMessage(state.error)} onRetry={() => void query.refetch()} /> : null}
      {state.kind === 'ready' && !tree.length ? <Empty icon="git-branch-outline" title={term ? 'No category matches' : 'No categories yet'} /> : null}
      {tree.map(({ hub, subs }) => (
        <Card key={hub._id} style={{ gap: 0, paddingTop: 2 }}>
          <Row c={hub} />
          {subs.map((s) => <Row key={s._id} c={s} sub />)}
        </Card>
      ))}
    </Screen>
  );
}
