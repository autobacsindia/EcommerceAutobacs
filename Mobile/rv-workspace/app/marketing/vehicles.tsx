/**
 * Vehicles (RV web: /team/marketing/vehicles → admin/vehicles). The marketing
 * team and the admin (server: adminOrMarketing).
 *   GET /vehicles/admin/all?page=&limit=20[&search=]    make or model; the server pages by number, as on RV web
 * Tapping a vehicle opens its form (marketing/vehicle-edit), where it is also
 * switched on or off. Delete is the admin's; fitting many products at once is
 * on RV web (one product's vehicles are set in its own form here).
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, type Vehicle } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { nextPageOf } from '../../src/api/marketing';
import { WebOnly } from '../../src/catalogue/parts';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, Field, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function VehicleRow({ v }: { v: Vehicle }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/marketing/vehicle-edit', params: { id: v._id } })} accessibilityRole="button" accessibilityLabel={`Edit ${v.make} ${v.model}`}>
      {({ pressed }) => (
        <Card style={[{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }, pressed && { opacity: 0.8 }]}>
          {v.image?.url
            ? <Image source={{ uri: v.image.url }} style={{ width: 56, height: 40, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="contain" />
            : <View style={{ width: 56, height: 40, borderRadius: radius.sm, backgroundColor: colors.bg }} />}
          <View style={{ flex: 1, gap: 4 }}>
            <T kind="bodyBold">{v.make} {v.model}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              <Chip label={v.isActive === false ? 'Off' : 'On'} tone={v.isActive === false ? 'grey' : 'ok'} />
              {v.productCount != null ? <Chip label={`${v.productCount} live products`} tone="grey" /> : null}
            </View>
          </View>
        </Card>
      )}
    </Pressable>
  );
}

export default function Vehicles() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.vehicles, 'list', search],
    queryFn: ({ pageParam }) => catalogueApi.vehicles({ page: pageParam, search }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.vehicles }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Vehicles' }} />
      <Button label="New vehicle" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/vehicle-edit')} />
      <Field label="Search" placeholder="Make or model" value={text} onChangeText={setText} autoCorrect={false} returnKeyType="search" />
      <PagedList
        query={query}
        what="Vehicles"
        rowsOf={(p) => p.vehicles}
        empty={<Empty icon="car-outline" title={search ? 'No vehicle matches' : 'No vehicles yet'} hint="Tap New vehicle to add one." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((v) => <VehicleRow key={v._id} v={v} />)}</View>}
      />
      <WebOnly>Fitting many products to a vehicle at once is on RV web. One product’s vehicles are set in its product form here. Deleting a vehicle is the admin’s.</WebOnly>
    </Screen>
  );
}
