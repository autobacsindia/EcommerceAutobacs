/**
 * Campaigns (RV web: /team/marketing/campaigns — app/admin/campaigns). The
 * marketing team and the admin (adminOrMarketing; a member and the head see
 * the same).
 *   GET   /campaigns                         every campaign, with its counters
 *   PATCH /campaigns/:id/status { status }   Go live / Turn off — after a yes
 * The list is the control panel, as on RV web: turning a live offer off is one
 * press away. A campaign changes what customers pay, so each switch asks first
 * and the list is read again after the server answered. The server refuses an
 * open campaign with no redemption cap; its words are shown as they are.
 */
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type CampaignRow } from '../../src/api';
import { formatDay } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { CAMPAIGN_STATUS, campaignCap, istDayOf } from '../../src/lib/marketingOffers';
import { loaded } from '../../src/lib/queryState';
import { CAMPAIGNS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, ListSkeleton } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const day = (iso: string | null) => (iso ? formatDay(istDayOf(iso)) : '—');

function CampaignCard({ c }: { c: CampaignRow }) {
  const qc = useQueryClient();
  const setStatus = useMutation({
    meta: { haptic: true },
    mutationFn: (status: 'live' | 'off') => marketingApi.setCampaignStatus(c._id, status),
    onSettled: () => qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY }),
  });
  const st = CAMPAIGN_STATUS[c.status];
  const cap = campaignCap(c);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{c.name}</T>
        <Chip label={st.label} tone={st.tone} />
      </View>
      <T kind="small">
        {[c.audience === 'list' ? 'Invited customers only' : 'Everyone', c.couponCode ? `code ${c.couponCode}` : null, `${day(c.startsAt)} → ${day(c.endsAt)}`].filter(Boolean).join(' · ')}
      </T>
      <T kind="body">
        {c.redeemedCount}{c.maxRedemptions != null ? ` / ${c.maxRedemptions}` : ''} redeemed · {rupees(c.discountGivenRupees)} given away
      </T>
      {cap === 'reached' ? <T kind="small" style={{ color: colors.bad }}>Cap reached — the offer has closed itself</T> : null}
      {cap === 'near' ? <T kind="small" style={{ color: colors.warn }}>Approaching the redemption cap</T> : null}
      {setStatus.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(setStatus.error)}</T> : null}
      {c.status === 'live' ? (
        <ConfirmButton
          label="Turn off"
          variant="danger"
          question={`Turn “${c.name}” off? Customers stop getting this discount from their next cart. Orders already placed keep theirs.`}
          confirmLabel="Yes, turn off"
          loading={setStatus.isPending}
          onConfirm={() => setStatus.mutate('off')}
        />
      ) : (
        <ConfirmButton
          label="Go live"
          question={`Make “${c.name}” live? ${c.audience === 'everyone' ? 'Every customer' : 'Invited customers'} get its discount at checkout straight away.`}
          confirmLabel="Yes, go live"
          loading={setStatus.isPending}
          onConfirm={() => setStatus.mutate('live')}
        />
      )}
      <Button label="Open" icon="chevron-forward" disabled={setStatus.isPending} onPress={() => router.push({ pathname: '/marketing/campaign', params: { slug: c.slug } })} />
    </Card>
  );
}

export default function Campaigns() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...CAMPAIGNS_KEY, 'list'], queryFn: () => marketingApi.campaigns() });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY }));
  const v = loaded(q);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Campaigns' }} />
      <T kind="small">
        Occasion-based offers. A campaign decides who qualifies and how much they get; changing it takes effect immediately, and never alters an order already placed.
      </T>
      {v.kind === 'loading' ? <ListSkeleton rows={3} /> : null}
      {v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : null}
      {v.kind === 'ready' && q.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}
      {v.kind === 'ready' && !v.data.length ? <Empty icon="megaphone-outline" title="No campaigns yet" /> : null}
      {v.kind === 'ready' ? <View style={{ gap: spacing.sm }}>{v.data.map((c) => <CampaignCard key={c._id} c={c} />)}</View> : null}
    </Screen>
  );
}
