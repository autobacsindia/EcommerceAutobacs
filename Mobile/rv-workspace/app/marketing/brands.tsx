/**
 * Brands (RV web: /team/marketing/brands → admin/brands). The marketing team
 * and the admin (server: adminOrMarketing).
 *   GET /brands?page=&limit=20&make=false[&active=true][&search=]    the server pages by number, as on RV web
 * Tapping a brand opens its form (marketing/brand-edit), where it is also
 * switched on or off. Delete is the admin's, and adding many products to a
 * brand at once is on RV web.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, type Brand } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { nextPageOf } from '../../src/api/marketing';
import { Toggle, WebOnly } from '../../src/catalogue/parts';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, Field, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function BrandRow({ b }: { b: Brand }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/marketing/brand-edit', params: { id: b._id } })} accessibilityRole="button" accessibilityLabel={`Edit ${b.name}`}>
      {({ pressed }) => (
        <Card style={[{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }, pressed && { opacity: 0.8 }]}>
          {b.logo
            ? <Image source={{ uri: b.logo }} style={{ width: 48, height: 48, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="contain" />
            : <View style={{ width: 48, height: 48, borderRadius: radius.sm, backgroundColor: colors.bg }} />}
          <View style={{ flex: 1, gap: 4 }}>
            <T kind="bodyBold">{b.name}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              <Chip label={b.isActive ? 'On' : 'Off'} tone={b.isActive ? 'ok' : 'grey'} />
              {b.productCount != null ? <Chip label={`${b.productCount} live product${b.productCount === 1 ? '' : 's'}`} tone="grey" /> : null}
            </View>
          </View>
        </Card>
      )}
    </Pressable>
  );
}

export default function Brands() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [inactiveToo, setInactiveToo] = useState(false);
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.brands, 'list', search, inactiveToo],
    queryFn: ({ pageParam }) => catalogueApi.brands({ page: pageParam, search, inactiveToo }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.brands }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Brands' }} />
      <Button label="New brand" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/brand-edit')} />
      <Field label="Search" placeholder="Brand name" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
      <Toggle label="Show switched-off brands too" value={inactiveToo} onChange={setInactiveToo} />
      <PagedList
        query={query}
        what="Brands"
        rowsOf={(p) => p.brands}
        empty={<Empty icon="pricetag-outline" title={search ? 'No brand matches' : 'No brands yet'} hint="Tap New brand to add one." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((b) => <BrandRow key={b._id} b={b} />)}</View>}
      />
      <WebOnly>Adding many products to a brand at once is on RV web. One product’s brand can be changed in its product form here. Deleting a brand is the admin’s.</WebOnly>
    </Screen>
  );
}
