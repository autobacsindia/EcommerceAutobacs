/**
 * Products (RV web: /team/marketing/products) — find a product to change its
 * price or stock. The marketing team and the admin (server: adminOrMarketing).
 *   GET /products/admin/list?page=&limit=20&search=   RV web's own table read; the server pages by number
 *                                                     (it offers no cursor here) — one bounded page at a
 *                                                     time, "Show more" asks for the next.
 * Read only: the price and stock printed are the server's. Everything else
 * about a product (name, photos, description, SEO, new products) is on RV web.
 */
import { useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { productsApi, type ProductRow } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { listPrice, stockLabel } from '../../src/lib/productEdit';
import { PRODUCT_LIST_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Card, Chip, Field, Screen, T, type Tone } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const STOCK_TONE: Record<string, Tone> = { in: 'ok', low: 'warn', out: 'bad', backorder: 'info' };

function ProductCard({ p }: { p: ProductRow }) {
  const image = p.images?.[0]?.url;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Change price or stock: ${p.name}`} onPress={() => router.push({ pathname: '/products/[id]', params: { id: p._id } })}>
      <Card style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
        {image ? (
          <Image source={{ uri: image }} style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.line }} resizeMode="cover" accessibilityIgnoresInvertColors />
        ) : (
          <View style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="image-outline" size={22} color={colors.muted} />
          </View>
        )}
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold" numberOfLines={2}>{p.name}</T>
          <T kind="body">{listPrice(p)}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={stockLabel(p.stock)} tone={STOCK_TONE[p.stock ?? ''] ?? 'grey'} />
            {p.isActive === false ? <Chip label="Draft" tone="warn" /> : null}
            {p.productType === 'variable' ? <Chip label={p.variantCount ? `${p.variantCount} models` : 'Has models'} tone="grey" /> : null}
            {p.productType === 'grouped' ? <Chip label="Grouped" tone="grey" /> : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Card>
    </Pressable>
  );
}

export default function Products() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...PRODUCT_LIST_KEY, search],
    queryFn: ({ pageParam }) => productsApi.list({ page: pageParam, search }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PRODUCT_LIST_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Products' }} />
      <Field label="Search" placeholder="Product name or SKU" value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none" returnKeyType="search" />
      <T kind="caption">Open a product to change its price or stock. Name, photos, description and everything else are edited on RV web.</T>
      <PagedList
        query={query}
        what="Products"
        rowsOf={(p) => p.products}
        empty={<Empty icon="bag-outline" title={search ? 'No product matches' : 'No products yet'} hint="New products are added on RV web." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => <ProductCard key={p._id} p={p} />)}</View>}
      />
    </Screen>
  );
}
