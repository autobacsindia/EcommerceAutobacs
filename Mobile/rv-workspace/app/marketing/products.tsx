/**
 * Products (RV web: /team/marketing/products → admin/products). The marketing
 * team and the admin (server: adminOrMarketing).
 *   GET /products/admin/list?page=&limit=20&search=&status=&productType=&category=    drafts included; the server pages by number
 *   GET /categories/:id                                        the picked category's name and parent
 * Search is the server's (the same catalogue search RV web uses). Tapping a
 * product opens its edit form (marketing/product-edit). Import and delete stay
 * on RV web.
 */
import { useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, type CatalogueProduct, type ProductStatusFilter, type ProductTypeFilter } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { nextPageOf } from '../../src/api/marketing';
import { BulkBar, toggleChosen, type Chosen } from '../../src/catalogue/BulkBar';
import { WebOnly } from '../../src/catalogue/parts';
import {
  festivalSettingLabel, hasModels, idOf, PRODUCT_TYPES, productUrl, SEO_REVIEW, seoReviewStatus, sizeClassLabel, STOCK_LABEL, stockOf,
} from '../../src/lib/catalogueForms';
import { rupees } from '../../src/lib/format';
import { productSeoScore, seoRating } from '../../src/lib/seoScore';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, Field, Screen, Segmented, T } from '../../src/ui';
import { FilterRow, FilterSelect } from '../../src/ui/FilterSelect';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

const RATING_TONE = { good: 'ok', 'needs-work': 'warn', poor: 'bad' } as const;
const STOCK_TONE = { in: 'ok', low: 'warn', out: 'bad', backorder: 'info' } as const;

/** `choose` is set while several are being picked: a tap then ticks the row instead of opening it. */
function ProductRow({ p, choose }: { p: CatalogueProduct; choose?: { on: boolean; toggle: () => void } }) {
  const thumb = (p.images ?? []).find((i) => i.isPrimary) ?? p.images?.[0];
  const stock = stockOf(p.stock);
  const score = productSeoScore(p);
  const review = SEO_REVIEW[seoReviewStatus(p.seoReview)];
  const url = productUrl(p);
  const cats = (p.categories ?? []).map((c) => (typeof c === 'string' ? '' : c.name ?? '')).filter(Boolean).join(', ');
  const price = hasModels(p) && p.priceMin != null && p.priceMax != null && p.priceMin !== p.priceMax
    ? `${rupees(p.priceMin)} – ${rupees(p.priceMax)}`
    : rupees(p.price);
  return (
    <Pressable
      onPress={choose?.toggle ?? (() => router.push({ pathname: '/marketing/product-edit', params: { id: p._id } }))}
      accessibilityRole={choose ? 'checkbox' : 'button'} accessibilityState={choose ? { checked: choose.on } : undefined} accessibilityLabel={`${choose ? 'Choose' : 'Edit'} ${p.name}`}
    >
      {({ pressed }) => (
        <Card style={[{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }, pressed && { opacity: 0.8 }]}>
          {choose ? <Ionicons name={choose.on ? 'checkbox' : 'square-outline'} size={22} color={choose.on ? colors.green : colors.muted} /> : null}
          {thumb?.url
            ? <Image source={{ uri: thumb.url }} style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" />
            : <View style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.bg }} />}
          <View style={{ flex: 1, gap: 4 }}>
            <T kind="bodyBold" numberOfLines={2}>{p.name}</T>
            <T kind="small">{price}{p.originalPrice && !hasModels(p) ? `  ·  MRP ${rupees(p.originalPrice)}` : ''}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {p.isActive === false ? <Chip label="Draft (hidden)" tone="grey" /> : <Chip label="Live" tone="ok" />}
              {hasModels(p) ? <Chip label={`${p.variantCount ?? 0} models`} tone="info" /> : null}
              <Chip label={STOCK_LABEL[stock]} tone={STOCK_TONE[stock]} />
              {p.isFeatured ? <Chip label="Featured" tone="ok" /> : null}
              <Chip label={`SEO ${score}/100`} tone={RATING_TONE[seoRating(score).rating]} />
              <Chip label={`SEO work: ${review.label}`} tone={review.tone} />
            </View>
            <T kind="caption">Diwali: {festivalSettingLabel(p.festivalOfferSetting)} · Size class: {sizeClassLabel(p)}</T>
            {cats ? <T kind="caption" numberOfLines={2}>{cats}</T> : null}
            {url ? (
              <Pressable accessibilityRole="link" accessibilityLabel={`Open ${p.name} on the website`} hitSlop={6} onPress={() => void Linking.openURL(url).catch(() => {})}>
                <T kind="small" style={{ color: colors.green }}>Open on the website</T>
              </Pressable>
            ) : null}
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
  const [type, setType] = useState<ProductTypeFilter>('all');
  // Another screen (Categories) opens the list on one category; "Every category" clears it.
  const { category = '', categoryName = '' } = useLocalSearchParams<{ category?: string; categoryName?: string }>();
  const cat = useQuery({ queryKey: CATALOGUE_KEYS.category(category), queryFn: () => catalogueApi.category(category), enabled: !!category });
  const cats = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'categories'], queryFn: () => catalogueApi.categories(false), staleTime: 5 * 60_000 });
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<Chosen>({});
  const pickCategory = (id: string) => router.setParams({ category: id, categoryName: cats.data?.find((c) => c._id === id)?.name ?? '' });
  const parent = cat.data?.parent;
  const parentId = idOf(parent ?? null);
  const parentName = typeof parent === 'object' ? parent?.name : cats.data?.find((c) => c._id === parentId)?.name;
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.products, 'list', search, status, type, category],
    queryFn: ({ pageParam }) => catalogueApi.products({ page: pageParam, search, status, filters: { type, category } }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.products }));
  const total = query.data?.pages[0]?.total;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Products' }} />
      <Button label="New product" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/product-new')} />
      <Field label="Search" placeholder="Name, SKU or brand" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
      <Segmented value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Live' }, { value: 'inactive', label: 'Drafts' }]} />
      <FilterRow active={type !== 'all' || !!category} onClear={() => { setType('all'); router.setParams({ category: '', categoryName: '' }); }}>
        <FilterSelect label="Type" allLabel="Every type" value={type === 'all' ? '' : type} onChange={(v) => setType((v || 'all') as ProductTypeFilter)} options={PRODUCT_TYPES} />
        <FilterSelect
          label="Category" allLabel="Every category" value={category} onChange={pickCategory}
          options={(cats.data ?? []).map((c) => ({ value: c._id, label: c.name }))}
        />
      </FilterRow>
      {category ? (
        <View style={{ gap: 4 }}>
          <T kind="small">Products in {cat.data?.name || categoryName || 'this category'} and its subcategories.</T>
          {parentId ? <Button label={`See all of ${parentName ?? 'the main category'}`} onPress={() => pickCategory(parentId)} /> : null}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Button label={choosing ? 'Stop choosing' : 'Choose several'} onPress={() => { setChoosing(!choosing); setChosen({}); }} />
        <Button label="Offers and size classes" onPress={() => router.push('/marketing/product-sets')} />
      </View>
      {choosing ? <BulkBar chosen={chosen} onDone={() => setChosen({})} /> : null}
      {total != null ? <T kind="caption">{total} product{total === 1 ? '' : 's'}</T> : null}
      <PagedList
        query={query}
        what="Products"
        rowsOf={(p) => p.products}
        empty={<Empty icon="bag-outline" title={search ? 'No product matches' : 'No products'} hint={search ? 'Try another word.' : undefined} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => (
          <ProductRow
            key={p._id} p={p}
            choose={choosing ? { on: !!chosen[p._id], toggle: () => setChosen((c) => toggleChosen(c, p._id, { festival: festivalSettingLabel(p.festivalOfferSetting), size: sizeClassLabel(p) })) } : undefined}
          />
        ))}</View>}
      />
      <WebOnly>
        Importing a file of products, and deleting one, are the admin’s, on RV web.
      </WebOnly>
    </Screen>
  );
}
