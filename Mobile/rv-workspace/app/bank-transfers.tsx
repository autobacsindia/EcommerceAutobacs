/**
 * Bank transfers (RV web /team/bank-transfers).
 *
 *   GET /staff/bank-transfers?status=pending|confirmed|rejected|withdrawn|all&cursor=
 *
 * Who sees what is the server's: a GTM seller sees the transfers recorded on
 * their own orders, the GTM head and Accounts see all of them. Tap one for its
 * full details, and to edit or withdraw it when the server allows
 * (bank-transfer/[id]). Accounts confirm or reject the waiting ones under
 * Approvals; a seller records one from the order. Every amount is the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { filterChoices, workApi, type BankTransfer } from '../src/api';
import type { TransferStatus } from '../src/api/work';
import { formatDay, formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { TransferProof } from '../src/payments/TransferProof';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { listFilters } from '../src/lib/listFilters';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const TABS: { value: TransferStatus; label: string }[] = [
  { value: 'pending', label: 'Waiting' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'all', label: 'All' },
];
const TONE: Record<string, 'ok' | 'bad' | 'warn' | 'info'> = { confirmed: 'ok', rejected: 'bad', pending: 'warn' };

function Row({ t }: { t: BankTransfer }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{t.customer.name || 'Customer'}{t.customer.city ? ` · ${t.customer.city}` : ''}</T>
          <T kind="caption">Order {t.orderNumber} · sold by {t.salesPerson || '—'}</T>
        </View>
        <T kind="h2">{rupees(t.amount)}</T>
      </View>
      <View style={{ flexDirection: 'row' }}><Chip label={t.statusLabel || t.status} tone={TONE[t.status] ?? 'info'} /></View>
      <T>Reference <T kind="bodyBold">{t.reference || '—'}</T></T>
      <T kind="small">Paid on {t.paidOn ? formatDay(t.paidOn.slice(0, 10)) : '—'} · recorded by {t.recordedBy} {formatWhen(t.recordedAt)}</T>
      {t.note ? <T kind="small">Note: {t.note}</T> : null}
      <TransferProof t={t} />
      <Button label="Full details" icon="open-outline" onPress={() => router.push({ pathname: '/bank-transfer/[id]', params: { id: t.id } })} />
    </Card>
  );
}

export default function BankTransfersScreen() {
  const [status, setStatus] = useState<TransferStatus>('pending');
  const choices = useQuery({ queryKey: ['filter-choices', 'bankTransfers'], queryFn: () => filterChoices('bankTransfers'), staleTime: 5 * 60_000 });
  const list = useListFilters(listFilters.bankTransfers(choices.data));
  const q = useInfiniteQuery({
    queryKey: ['bank-transfers', status, list.query],
    queryFn: ({ pageParam }) => workApi.bankTransfers(pageParam, status, list.query),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pull = usePullRefresh(() => q.refetch());
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Bank transfers' }} />
      <T kind="small" style={{ color: colors.muted }}>Customers who paid an order by bank transfer. Accounts checks the bank and confirms or rejects. A transfer is recorded from its order.</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="tablist">
        {TABS.map((t) => <FilterChip key={t.value} label={t.label} on={status === t.value} onPress={() => setStatus(t.value)} />)}
      </View>
      <ListFilters list={list} placeholder="Order no., customer, UTR, amount or salesman" />
      <PagedList
        query={q}
        what="Bank transfers"
        rowsOf={(p) => p.transfers}
        render={(rows: BankTransfer[]) => rows.map((t) => <Row key={t.id} t={t} />)}
        empty={<Empty title={list.narrowed ? 'No bank transfers match' : 'No bank transfers here'} hint={!list.narrowed && status === 'pending' ? 'Nothing is waiting for Accounts.' : undefined} />}
      />
    </Screen>
  );
}
