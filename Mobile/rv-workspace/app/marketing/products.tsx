/**
 * Products (RV web: /team/marketing/products → admin/products). The marketing
 * team and the admin (server: adminOrMarketing).
 *   GET /products/admin/list?page=&limit=20&search=&status=    drafts included; the server pages by number, as on RV web
 * Search is the server's (the same catalogue search RV web uses). Tapping a
 * product opens its edit form (marketing/product-edit). New products, bulk
 * changes, import and delete stay on RV web.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, type CatalogueProduct, type ProductStatusFilter } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { nextPageOf } from '../../src/api/marketing';
import { WebOnly } from '../../src/catalogue/parts';
import { hasModels, STOCK_LABEL, stockOf } from '../../src/lib/catalogueForms';
import { rupees } from '../../src/lib/format';
import { colors, radius, spacing } from '../../src/theme';
import { Card, Chip, Field, Screen, Segmented, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

const STOCK_TONE = { in: 'ok', low: 'warn', out: 'bad', backorder: 'info' } as const;

function ProductRow({ p }: { p: CatalogueProduct }) {
  const thumb = (p.images ?? []).find((i) => i.isPrimary) ?? p.images?.[0];
  const stock = stockOf(p.stock);
  const price = hasModels(p) && p.priceMin != null && p.priceMax != null && p.priceMin !== p.priceMax
    ? `${rupees(p.priceMin)} – ${rupees(p.priceMax)}`
    : rupees(p.price);
  return (
    <Pressable onPress={() => router.push({ pathname: '/marketing/product-edit', params: { id: p._id } })} accessibilityRole="button" accessibilityLabel={`Edit ${p.name}`}>
      {({ pressed }) => (
        <Card style={[{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }, pressed && { opacity: 0.8 }]}>
          {thumb?.url
            ? <Image source={{ uri: thumb.url }} style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" />
            : <View style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.bg }} />}
          <View style={{ flex: 1, gap: 4 }}>
            <T kind="bodyBold" numberOfLines={2}>{p.name}</T>
            <T kind="small">{price}{p.originalPrice && !hasModels(p) ? `  ·  MRP ${rupees(p.originalPrice)}` : ''}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {p.isActive === false ? <Chip label="Draft (hidden)" tone="grey" /> : <Chip label="Live" tone="ok" />}
              {hasModels(p) ? <Chip label={`${p.variantCount ?? 0} models`} tone="info" /> : <Chip label={STOCK_LABEL[stock]} tone={STOCK_TONE[stock]} />}
            </View>
          </View>
        </Card>
      )}
    </Pressable>
  );
}

export default function Products() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<ProductStatusFilter>('all');
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.products, 'list', search, status],
    queryFn: ({ pageParam }) => catalogueApi.products({ page: pageParam, search, status }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.products }));
  const total = query.data?.pages[0]?.total;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Products' }} />
      <Field label="Search" placeholder="Name, SKU or brand" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
      <Segmented value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Live' }, { value: 'inactive', label: 'Drafts' }]} />
      {total != null ? <T kind="caption">{total} product{total === 1 ? '' : 's'}</T> : null}
      <PagedList
        query={query}
        what="Products"
        rowsOf={(p) => p.products}
        empty={<Empty icon="bag-outline" title={search ? 'No product matches' : 'No products'} hint={search ? 'Try another word.' : undefined} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => <ProductRow key={p._id} p={p} />)}</View>}
      />
      <WebOnly>
        New products, models (variants) and their prices, the long description, parcel size, offers, bulk changes, import and delete are on RV web — the full form saves those together.
      </WebOnly>
    </Screen>
  );
}
