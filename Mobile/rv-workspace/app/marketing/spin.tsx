/**
 * Spin to win (RV web: /team/marketing/spin — app/admin/spin). The marketing
 * team and the admin (adminOrMarketing; a member and the head see the same).
 *   GET /spin/admin/campaigns?before=    newest first, keyset
 * A campaign decides WHEN the wheel is offered and to which orders; prizes and
 * odds live inside it (marketing/spin-campaign). "New campaign" opens
 * marketing/spin-new — always created as a draft.
 */
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { marketingApi, type SpinCampaign } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { SPIN_STATUS } from '../../src/lib/marketingOffers';
import { SPIN_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function Row({ c }: { c: SpinCampaign }) {
  const st = SPIN_STATUS[c.status];
  return (
    <Card style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{c.name}</T>
        <Chip label={st.label} tone={st.tone} />
      </View>
      <T kind="caption">{c.slug} · {st.hint}</T>
      <T kind="small">{formatWhen(c.startsAt)} → {formatWhen(c.endsAt)} · goodie rate {c.goodieWinRatePercent}%</T>
      <Button label="Manage" icon="chevron-forward" onPress={() => router.push({ pathname: '/marketing/spin-campaign', params: { id: c._id } })} />
    </Card>
  );
}

export default function Spin() {
  const qc = useQueryClient();
  const q = useInfiniteQuery({
    queryKey: [...SPIN_KEY, 'list'],
    queryFn: ({ pageParam }) => marketingApi.spinCampaigns(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SPIN_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Spin to win' }} />
      <T kind="small">A reward after every paid order. Everyone wins something — the odds follow your stock automatically, so you never type a percentage.</T>
      <Button label="New campaign" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/spin-new')} />
      <PagedList
        query={q}
        what="Spin to win"
        rowsOf={(p) => p.campaigns}
        empty={<Empty icon="gift-outline" title="No campaigns yet" hint="Create one to get started." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <Row key={c._id} c={c} />)}</View>}
      />
    </Screen>
  );
}
