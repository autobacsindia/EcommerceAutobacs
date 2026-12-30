/**
 * Products by Diwali offer or by size class (RV web: the two lists under
 * admin/products, FestivalOfferExceptions and ShippingClassList). The marketing
 * team and the admin.
 *   GET /products/admin/festival-offer-exceptions?mode=&cursor=&limit=50   products not on Automatic (keyset)
 *   GET /products/admin/shipping-class?class=&cursor=&limit=50             products in one size class (keyset)
 * Several can be chosen and changed together (src/catalogue/BulkBar). The
 * standard box of each class is the admin's, on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, type ShippingClass } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { BulkBar, toggleChosen, type Chosen } from '../../src/catalogue/BulkBar';
import { festivalSettingLabel, SHIPPING_CLASS_LABELS, sizeClassLabel } from '../../src/lib/catalogueForms';
import { rupees } from '../../src/lib/format';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Screen, Segmented, T } from '../../src/ui';
import { FilterSelect } from '../../src/ui/FilterSelect';
import { Empty, PagedList } from '../../src/ui/kit';
import { Pressable } from '../../src/ui/selectable';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

type RowView = { id: string; name: string; text: string; now: string };

function Rows({ rows, chosen, onToggle }: { rows: RowView[]; chosen: Chosen; onToggle: (r: RowView) => void }) {
  return (
    <Card style={{ gap: 0, paddingVertical: 2 }}>
      {rows.map((r, i) => {
        const on = !!chosen[r.id];
        return (
          <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
            <Pressable onPress={() => onToggle(r)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Choose ${r.name}`} hitSlop={8} style={{ paddingVertical: 12 }}>
              <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
            </Pressable>
            <Pressable onPress={() => router.push({ pathname: '/marketing/product-edit', params: { id: r.id } })} accessibilityRole="button" accessibilityLabel={`Edit ${r.name}`} style={{ flex: 1, paddingVertical: 10 }}>
              <T kind="body">{r.name}</T>
              <T kind="caption">{r.text}</T>
            </Pressable>
          </View>
        );
      })}
    </Card>
  );
}

function Festival() {
  const [mode, setMode] = useState<'' | 'none' | 'custom'>('');
  const [chosen, setChosen] = useState<Chosen>({});
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.festivalExceptions, mode], queryFn: ({ pageParam }) => catalogueApi.festivalExceptions(mode, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <T kind="small">Products with a special Diwali offer. All others are on Automatic.</T>
      <FilterSelect label="Diwali offer" allLabel="Excluded and custom" value={mode} onChange={(v) => { setMode(v as typeof mode); setChosen({}); }} options={[{ value: 'none', label: 'Excluded only' }, { value: 'custom', label: 'Custom % only' }]} />
      <BulkBar only="festival" chosen={chosen} onDone={() => setChosen({})} />
      <PagedList
        query={query} what="Diwali offers" rowsOf={(p) => p.products} empty={<Empty icon="pricetag-outline" title="No product has a special Diwali offer" />}
        render={(rows) => (
          <Rows
            chosen={chosen} onToggle={(r) => setChosen((c) => toggleChosen(c, r.id, { festival: r.now }))}
            rows={rows.map((p) => { const now = festivalSettingLabel(p.festivalOfferSetting); return { id: p._id, name: p.name, now, text: `${rupees(p.price)} · ${now}` }; })}
          />
        )}
      />
    </>
  );
}

function SizeClass() {
  const [cls, setCls] = useState<ShippingClass | 'none'>('none');
  const [chosen, setChosen] = useState<Chosen>({});
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.sizeClass, cls], queryFn: ({ pageParam }) => catalogueApi.sizeClassList(cls, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <FilterSelect
        label="Size class" value={cls} onChange={(v) => { setCls(v as typeof cls); setChosen({}); }}
        options={[{ value: 'none', label: 'Not set yet' }, ...(Object.entries(SHIPPING_CLASS_LABELS)).map(([value, label]) => ({ value, label }))]}
      />
      <BulkBar only="size" chosen={chosen} onDone={() => setChosen({})} />
      <PagedList
        query={query} what="Size classes" rowsOf={(p) => p.products} empty={<Empty icon="cube-outline" title={cls === 'none' ? 'Every product has a size class' : 'No product in this class'} />}
        render={(rows) => {
          const view = rows.map((p) => { const now = sizeClassLabel(p); return { id: p._id, name: p.name, now, text: `${now}${p.isActive === false ? ' · draft' : ''}` }; });
          return (
            <View style={{ gap: spacing.sm }}>
              <Button label={`Choose all shown (${view.length})`} onPress={() => setChosen(Object.fromEntries(view.map((r) => [r.id, { size: r.now }])))} />
              <Rows rows={view} chosen={chosen} onToggle={(r) => setChosen((c) => toggleChosen(c, r.id, { size: r.now }))} />
            </View>
          );
        }}
      />
      <T kind="caption">The standard box of each class is changed by the admin on RV web.</T>
    </>
  );
}

export default function ProductSets() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'festival' | 'size'>('festival');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: tab === 'festival' ? CATALOGUE_KEYS.festivalExceptions : CATALOGUE_KEYS.sizeClass }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Offers and size classes' }} />
      <Segmented value={tab} onChange={setTab} options={[{ value: 'festival', label: 'Diwali offer' }, { value: 'size', label: 'Size class' }]} />
      {tab === 'festival' ? <Festival /> : <SizeClass />}
    </Screen>
  );
}
