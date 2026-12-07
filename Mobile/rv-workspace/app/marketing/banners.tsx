/**
 * Promo banners (RV web: /team/marketing/promo-banners) — the offer strip
 * across the top of the website. The marketing team and the admin.
 *   GET   /promo-banners/admin?before=              keyset pages; `state` is the server's verdict
 *   PATCH /promo-banners/admin/:id/toggle { isActive }   after a yes — the server purges its own caches
 * Nothing is optimistic and the phone never works out which banner is showing:
 * after the answer the list is read again and the server's `state` is printed.
 * "New banner" and "Edit" open the form (marketing/banner-edit); deleting is the admin's, on RV web.
 */
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type PromoBanner } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { BANNER_STATE } from '../../src/lib/marketing';
import { BANNERS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function BannerCard({ b }: { b: PromoBanner }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => marketingApi.setBannerActive(b._id, !b.isActive),
    onSettled: () => qc.invalidateQueries({ queryKey: BANNERS_KEY }),
  });
  const state = BANNER_STATE[b.state] ?? { label: b.state, tone: 'grey' as const };
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{b.title || 'Untitled banner'}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={state.label} tone={state.tone} />
        <Chip label={b.isActive ? 'Switch: on' : 'Switch: off'} tone="grey" />
      </View>
      <T kind="caption">
        {[b.linkPath ? `Opens ${b.linkPath}` : null, b.startsAt ? `from ${formatWhen(b.startsAt)}` : null, b.endsAt ? `until ${formatWhen(b.endsAt)}` : null].filter(Boolean).join(' · ') || 'No dates set'}
      </T>
      {toggle.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(toggle.error)}</T> : null}
      <ConfirmButton
        label={b.isActive ? 'Switch off' : 'Switch on'}
        variant={b.isActive ? 'outline' : 'primary'}
        question={b.isActive
          ? `Switch “${b.title}” off? If it is showing, it comes off the top of the website within about a minute.`
          : `Switch “${b.title}” on? Inside its dates it shows across the top of the website for every visitor, within about a minute.`}
        confirmLabel={b.isActive ? 'Yes, switch off' : 'Yes, switch on'}
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
      />
      <Button label="Edit" icon="create-outline" disabled={toggle.isPending} onPress={() => router.push({ pathname: '/marketing/banner-edit', params: { id: b._id } })} />
    </Card>
  );
}

export default function Banners() {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: BANNERS_KEY,
    queryFn: ({ pageParam }) => marketingApi.banners(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: BANNERS_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Promo banners' }} />
      <Button label="New banner" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/banner-edit')} />
      <PagedList
        query={query}
        what="Promo banners"
        rowsOf={(p) => p.banners}
        empty={<Empty icon="image-outline" title="No banners yet" hint="Tap New banner to make one." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((b) => <BannerCard key={b._id} b={b} />)}</View>}
      />
    </Screen>
  );
}
