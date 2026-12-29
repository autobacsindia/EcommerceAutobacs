/**
 * The products of one brand, or the products that fit one vehicle (RV web:
 * admin/brands/[id]/products and admin/vehicles/[id]/products). The marketing
 * team and the admin (server: adminOrMarketing).
 *   GET    /brands/:id/products?page=              live products only; the server pages by number
 *   GET    /vehicles/:id/products?page=[&search=]
 *   GET    /products?search=&limit=20              to find products to add
 *   POST   /brands/:id/products · /vehicles/:id/products/map   { productIds }
 *   DELETE /brands/:id/products/:productId · /vehicles/:id/products/:productId   takes it off the list; the product stays
 * Every change asks first (src/catalogue/linkProducts).
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type LinkedKind, type LinkedProduct } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { nextPageOf } from '../../src/api/marketing';
import { LINK_MAX, linkChosen, linkQuestion, unlinkOne, type ChosenProduct } from '../../src/catalogue/linkProducts';
import { rupees } from '../../src/lib/format';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, PagedList, Section } from '../../src/ui/kit';
import { Pressable } from '../../src/ui/selectable';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function Row({ kind, id, name, p }: { kind: LinkedKind; id: string; name: string; p: LinkedProduct }) {
  const qc = useQueryClient();
  const off = useMutation({
    meta: { haptic: true },
    mutationFn: () => unlinkOne(catalogueApi, kind, id, name, p._id),
    onSettled: () => qc.invalidateQueries({ queryKey: ['catalogue'] }),
  });
  const thumb = p.images?.find((i) => i.isPrimary) ?? p.images?.[0];
  return (
    <Card style={{ gap: spacing.sm }}>
      <Pressable
        onPress={() => router.push({ pathname: '/marketing/product-edit', params: { id: p._id } })} accessibilityRole="button" accessibilityLabel={`Edit ${p.name}`}
        style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}
      >
        {thumb?.url
          ? <Image source={{ uri: thumb.url }} style={{ width: 48, height: 48, borderRadius: radius.sm, backgroundColor: colors.bg }} />
          : <View style={{ width: 48, height: 48, borderRadius: radius.sm, backgroundColor: colors.bg }} />}
        <View style={{ flex: 1 }}>
          <T kind="body">{p.name}</T>
          <T kind="caption">{[p.price != null ? rupees(p.price) : '', kind === 'vehicle' ? p.brand : ''].filter(Boolean).join(' · ')}</T>
        </View>
      </Pressable>
      {off.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(off.error)}</T> : null}
      <ConfirmButton
        label={kind === 'brand' ? 'Take off this brand' : 'Take off this vehicle'} variant="outline" loading={off.isPending} disabled={off.isPending}
        question={kind === 'brand'
          ? `Change the brand of “${p.name}” from ${name} to no brand? The product itself stays.`
          : `Take “${p.name}” off ${name}? Its model years for this vehicle are removed too. The product itself stays.`}
        confirmLabel="Yes, take it off" onConfirm={() => off.mutate()}
      />
    </Card>
  );
}

function AddProducts({ kind, id, name, shown }: { kind: LinkedKind; id: string; name: string; shown: LinkedProduct[] }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<ChosenProduct[]>([]);
  const search = useDebounced(text.trim());
  const found = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'live-products', search, 20], queryFn: () => catalogueApi.liveProducts(search, 20), enabled: search.length > 1 });
  const add = useMutation({
    meta: { haptic: true },
    mutationFn: () => linkChosen(catalogueApi, kind, id, chosen),
    onSuccess: () => { setChosen([]); setText(''); },
    // The search results show each product's brand, so they are read again too.
    onSettled: () => qc.invalidateQueries({ queryKey: ['catalogue'] }),
  });
  const already = (p: { _id: string; brand?: string }) =>
    shown.some((s) => s._id === p._id) || (kind === 'brand' && (p.brand ?? '').trim().toLowerCase() === name.trim().toLowerCase());
  const options = search.length > 1 ? (found.data ?? []).filter((p) => !already(p) && !chosen.some((c) => c._id === p._id)) : [];
  const many = chosen.length > LINK_MAX[kind];
  const pick = (p: ChosenProduct) => { add.reset(); setChosen((c) => [...c, { _id: p._id, name: p.name, brand: p.brand }]); };
  return (
    <Section title="Add products">
      <Card style={{ gap: spacing.sm }}>
        <Field label="Find a product" placeholder="Product name" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
        {options.map((p) => (
          <Pressable key={p._id} onPress={() => pick(p)} disabled={add.isPending} accessibilityRole="button" accessibilityLabel={`Choose ${p.name}`} style={{ flexDirection: 'row', gap: spacing.sm, paddingVertical: 8, alignItems: 'center' }}>
            <Ionicons name="add-circle-outline" size={20} color={colors.muted} />
            <View style={{ flex: 1 }}>
              <T kind="body">{p.name}</T>
              {kind === 'brand' ? <T kind="caption">Current: {p.brand?.trim() || 'no brand'}</T> : null}
            </View>
          </Pressable>
        ))}
        {search.length > 1 && found.isSuccess && !options.length ? <T kind="caption">No other product matches.</T> : null}
        {found.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(found.error)}</T> : null}
        {chosen.length ? <T kind="bodyBold">{chosen.length} chosen</T> : null}
        {chosen.map((p) => <Button key={p._id} label={`Remove ${p.name}`} disabled={add.isPending} onPress={() => setChosen((c) => c.filter((x) => x._id !== p._id))} />)}
        {many ? <T kind="small" style={{ color: colors.bad }}>Choose at most {LINK_MAX[kind]} products at a time.</T> : null}
        {add.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(add.error)}</T> : null}
        {add.isSuccess && !chosen.length ? <T kind="small" style={{ color: colors.green }}>{add.data} product{add.data === 1 ? '' : 's'} added.</T> : null}
        <ConfirmButton
          label="Add the chosen products" question={linkQuestion(kind, name, chosen)} confirmLabel="Yes, add" disabled={!chosen.length || many || add.isPending}
          loading={add.isPending} onConfirm={() => add.mutate()}
        />
      </Card>
    </Section>
  );
}

export default function LinkedProducts() {
  const params = useLocalSearchParams<{ kind: string; id: string; name: string }>();
  const kind: LinkedKind = params.kind === 'vehicle' ? 'vehicle' : 'brand';
  const { id, name } = params;
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const key = [...(kind === 'brand' ? CATALOGUE_KEYS.brands : CATALOGUE_KEYS.vehicles), 'products', id] as const;
  const query = useInfiniteQuery({
    queryKey: [...key, search], queryFn: ({ pageParam }) => catalogueApi.linkedProducts(kind, id, { page: pageParam, search }),
    initialPageParam: 1, getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: key }));
  const total = query.data?.pages[0]?.total;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: name || 'Products' }} />
      <AddProducts kind={kind} id={id} name={name ?? ''} shown={query.data?.pages.flatMap((p) => p.products) ?? []} />
      {kind === 'vehicle' ? <Field label="Search its products" placeholder="Product name" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" /> : null}
      {total != null ? <T kind="caption">{total} live product{total === 1 ? '' : 's'}. Drafts are not listed.</T> : null}
      <PagedList
        query={query} what="Products" rowsOf={(p) => p.products} empty={<Empty icon="cube-outline" title={search ? 'No product matches' : 'No live products yet'} hint="Find a product above to add it." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => <Row key={p._id} kind={kind} id={id} name={name ?? ''} p={p} />)}</View>}
      />
    </Screen>
  );
}
