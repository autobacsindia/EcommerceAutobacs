/**
 * Coupons (RV web: /team/marketing/coupons) — the marketing team and the admin.
 *   GET /coupons?page=&limit=20&search=     the server pages by number (as on RV web); "Show more" asks for the next
 *   PUT /coupons/:id { isActive }           switch a code on / off — after a yes
 * A coupon is a discount customers can use at checkout, so the switch asks
 * first and nothing changes on screen until the server answered; the list is
 * then read again. The discount itself is always worked out by the server at
 * checkout — this screen only prints the saved code. "New coupon" and "Edit"
 * open the form (marketing/coupon-edit); deleting is the admin's, on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type Coupon } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { couponLine, couponUsage } from '../../src/lib/marketing';
import { COUPONS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function CouponCard({ c }: { c: Coupon }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => marketingApi.setCouponActive(c._id, !c.isActive),
    // Never optimistic: the list is read again whatever the server said.
    onSettled: () => qc.invalidateQueries({ queryKey: COUPONS_KEY }),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold" style={{ letterSpacing: 0.5 }}>{c.code}</T>
        <Chip label={c.isActive ? 'On' : 'Off'} tone={c.isActive ? 'ok' : 'grey'} />
        {c.visibility === 'hidden' ? <Chip label="Hidden" tone="grey" /> : null}
      </View>
      <T kind="body">{couponLine(c)}</T>
      <T kind="caption">
        {[c.minCartValue ? `Cart of ${rupees(c.minCartValue)} or more` : null, couponUsage(c), c.expiresAt ? `ends ${formatWhen(c.expiresAt)}` : 'no end date'].filter(Boolean).join(' · ')}
      </T>
      {toggle.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(toggle.error)}</T> : null}
      <ConfirmButton
        label={c.isActive ? 'Switch off' : 'Switch on'}
        variant={c.isActive ? 'outline' : 'primary'}
        question={c.isActive
          ? `Switch ${c.code} off? Customers can no longer use it at checkout, starting now.`
          : `Switch ${c.code} on? Customers can use it at checkout straight away: ${couponLine(c)}.`}
        confirmLabel={c.isActive ? 'Yes, switch off' : 'Yes, switch on'}
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
      />
      <Button label="Edit" icon="create-outline" disabled={toggle.isPending} onPress={() => router.push({ pathname: '/marketing/coupon-edit', params: { id: c._id } })} />
    </Card>
  );
}

export default function Coupons() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...COUPONS_KEY, search],
    queryFn: ({ pageParam }) => marketingApi.coupons({ page: pageParam, search }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: COUPONS_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Coupons' }} />
      <Button label="New coupon" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/coupon-edit')} />
      <Field label="Search" placeholder="Coupon code" value={text} onChangeText={setText} autoCapitalize="characters" autoCorrect={false} returnKeyType="search" />
      <PagedList
        query={query}
        what="Coupons"
        rowsOf={(p) => p.coupons}
        empty={<Empty icon="ticket-outline" title={search ? 'No coupon matches' : 'No coupons yet'} hint="Tap New coupon to make one." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <CouponCard key={c._id} c={c} />)}</View>}
      />
    </Screen>
  );
}
