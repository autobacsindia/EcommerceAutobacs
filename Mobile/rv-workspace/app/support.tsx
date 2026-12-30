/** Customer support tickets (RV web admin/support). The admin only, as on the server. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { adminDeskApi } from '../src/api';
import type { Ticket } from '../src/api/adminDesk';
import { nextPageOf } from '../src/api/marketing';
import { replyLate, TICKET_CHANNEL, TICKET_PRIORITY, TICKET_STATUS, TICKET_TABS, ticketQuery, type TicketTab } from '../src/lib/adminDesk';
import { formatWhen } from '../src/lib/dates';
import { spacing } from '../src/theme';
import { Card, Chip, Screen, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { ChipRow, FilterChip, SearchBar } from '../src/ui/premium';
import { Pressable } from '../src/ui/selectable';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { SUPPORT_KEY } from '../src/work/keys';

function TicketCard({ t, now }: { t: Ticket; now: number }) {
  const s = TICKET_STATUS[t.status];
  return (
    <Pressable onPress={() => router.push({ pathname: '/support-ticket', params: { id: t._id } })} accessibilityRole="button" accessibilityLabel={`Open ${t.reference}, ${t.subject}`}>
      <Card style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <Chip label={s?.label ?? t.status} tone={s?.tone ?? 'grey'} />
          {t.priority !== 'normal' ? <Chip label={TICKET_PRIORITY[t.priority] ?? t.priority} tone={t.priority === 'low' ? 'grey' : 'warn'} /> : null}
          {replyLate(t, now) ? <Chip label="First reply late" tone="bad" /> : null}
        </View>
        <T kind="bodyBold">{t.subject}</T>
        {t.preview ? <T kind="small" numberOfLines={2}>{t.preview}</T> : null}
        <T kind="caption">{[t.reference, TICKET_CHANNEL[t.channel], t.requester.name || t.requester.email, (t.messageCount ?? 0) > 1 ? `${t.messageCount} messages` : '', formatWhen(t.lastMessageAt)].filter(Boolean).join(' · ')}</T>
        <T kind="caption">{t.assignee?.name ?? 'Unassigned'}</T>
      </Card>
    </Pressable>
  );
}

export default function Support() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TicketTab>('open');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SUPPORT_KEY }));
  const query = useInfiniteQuery({
    queryKey: [...SUPPORT_KEY, 'list', tab, q],
    queryFn: ({ pageParam }) => adminDeskApi.tickets({ ...ticketQuery(tab), ...(q && { q }) }, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const counts = query.data?.pages[0]?.counts;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Support' }} />
      {counts ? <T kind="small">{`${counts.open} open · ${counts.unassigned} unassigned · ${counts.breached} late for a first reply · ${counts.awaitingCustomer} awaiting the customer`}</T> : null}
      <SearchBar value={search} onChange={setSearch} placeholder="Subject, name or email" />
      <ChipRow>{TICKET_TABS.map((x) => <FilterChip key={x.value} label={x.label} on={tab === x.value} onPress={() => setTab(x.value)} />)}</ChipRow>
      <PagedList query={query} what="Support" rowsOf={(p) => p.rows}
        empty={<Empty icon="chatbubbles-outline" title={tab === 'open' && !q ? 'No open tickets' : 'Nothing here'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((t) => <TicketCard key={t._id} t={t} now={query.dataUpdatedAt} />)}</View>} />
    </Screen>
  );
}
