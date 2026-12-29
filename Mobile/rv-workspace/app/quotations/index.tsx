/**
 * Quotations (/staff/sales/quotations): RV web's tabs, with search. Carkart requests
 * nobody has taken yet show to every seller. A seller sees their own; the GTM head and the admin see
 * the team's (the server decides). New quotation opens the form (sellers); accepting stays on RV web
 * — prices and discounts are worked out there by the server, never on the phone.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAccess } from '../../src/auth/session';
import { filterChoices, workApi, type Quotation, type QuotationTab } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { quotationChip } from '../../src/lib/deal';
import { rupees, statusLabel } from '../../src/lib/format';
import { QUOTATIONS_KEY } from '../../src/work/keys';
import { QUOTATION_TONE } from '../../src/work/tones';
import { colors } from '../../src/theme';
import { Button, Card, Chip, Li, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { listFilters } from '../../src/lib/listFilters';
import { ListFilters, useListFilters } from '../../src/ui/ListFilters';
import { ChipRow, FilterChip } from '../../src/ui/premium';
import { QuotesToChase } from '../../src/sales/QuotesToChase';
import { Pressable } from '../../src/ui/selectable';

const TABS: { value: QuotationTab; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'carkart', label: 'Carkart requests' },
  { value: 'approval', label: 'Needs approval' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

const EMPTY: Partial<Record<QuotationTab, string>> = { approval: 'No discount waiting', carkart: 'No new Carkart requests' };

function Line({ q, last }: { q: Quotation; last: boolean }) {
  const chip = quotationChip(q);
  return (
    <Pressable onPress={() => router.push({ pathname: '/quotations/[id]', params: { id: q.id } })} accessibilityRole="button" accessibilityLabel={`Quotation ${q.number} for ${q.customer.name ?? ''}`}>
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{q.partner ? `${q.partner.companyName} · Carkart` : q.customer.name || 'No name'}</T>
            <T kind="bodyBold">{rupees(q.totalAmount)}</T>
          </View>
          <T kind="small" numberOfLines={1}>{[q.number, q.items[0]?.name, q.items.length > 1 ? `+${q.items.length - 1} more` : null].filter(Boolean).join(' · ')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Chip label={chip?.label ?? statusLabel(q.status)} tone={chip ? 'warn' : QUOTATION_TONE[q.status] ?? 'grey'} />
            {q.approval.state === 'pending' ? <Chip label="Discount waiting" tone="warn" icon="time-outline" /> : null}
            {q.hold?.due ? <Chip label="Call back now" tone="bad" icon="call-outline" /> : null}
            {q.hold && !q.hold.due ? <T kind="caption">Follow up {formatWhen(q.hold.until)}</T> : null}
            <T kind="caption">{[q.salesPerson, formatWhen(q.createdAt)].filter(Boolean).join(' · ')}</T>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

export default function Quotations() {
  const qc = useQueryClient();
  const access = useAccess();
  const [tab, setTab] = useState<QuotationTab>('open');
  const choices = useQuery({ queryKey: ['filter-choices', 'sales'], queryFn: () => filterChoices('sales'), staleTime: 5 * 60_000 });
  const list = useListFilters(listFilters.quotations(choices.data, tab === 'on_hold'));
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...QUOTATIONS_KEY, tab, list.query],
    queryFn: ({ pageParam }) => workApi.quotations({ tab, filters: list.query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const count = query.data?.pages[0]?.summary?.count;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: QUOTATIONS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Quotations' }} />
      {access.newQuotation ? <Button label="New quotation" icon="add-outline" variant="primary" onPress={() => router.push('/quotations/new')} /> : null}
      <QuotesToChase />
      <ChipRow>{TABS.map((t) => <FilterChip key={t.value} label={t.label} on={t.value === tab} onPress={() => setTab(t.value)} />)}</ChipRow>
      <ListFilters list={list} placeholder="Customer, phone or Q-number" />
      {count != null ? <T kind="caption">{count} quotation{count === 1 ? '' : 's'}</T> : null}
      <PagedList
        query={query}
        what="Quotations"
        rowsOf={(p) => p.quotations}
        empty={<Empty icon="document-text-outline" title={list.narrowed ? 'No quotations match' : EMPTY[tab] ?? 'No quotations here'} hint={access.newQuotation && tab !== 'carkart' ? 'Tap New quotation to make one.' : undefined} />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((x, i) => <Line key={x.id} q={x} last={i === rows.length - 1} />)}</Card>}
      />
    </Screen>
  );
}
