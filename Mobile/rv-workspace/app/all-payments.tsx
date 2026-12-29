/**
 * All payments (RV web /team/payments?tab=all): what the company pays, what customers
 * paid and what went back to them. The Procurement head only, to look at; salary and EPF
 * stay with Accounts (the server leaves them out).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { customerMoneyApi, filterChoices, type MoneyView, type MyPaymentPage } from '../src/api';
import { ALL_STATUSES, ALL_VIEWS, moneyLine, moneyTone, type AllView } from '../src/lib/customerMoney';
import { formatDay, istDate } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { ALL_PAYMENTS_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, Chip, Li, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { listFilters, type ListQuery } from '../src/lib/listFilters';
import { foreignText } from '../src/lib/listResult';
import { ListFilters, ResultLine, useListFilters } from '../src/ui/ListFilters';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

const day = (iso: string) => formatDay(istDate(new Date(iso)));
type Row = { key: string; title: string; line: string; amount: string; label: string; status: string; open: () => void };

async function read(view: AllView, o: { status: string; filters: ListQuery; cursor: string | null }): Promise<{ rows: Row[]; nextCursor: string | null; summary?: MyPaymentPage['summary'] }> {
  if (view === 'out') {
    const page = await customerMoneyApi.paidOut(o);
    return {
      nextCursor: page.nextCursor, summary: page.summary,
      rows: page.requests.map((p) => ({
        key: p.id, title: `${p.number} · ${p.payee?.name || p.categoryLabel || 'Payment'}`, status: p.status, label: p.statusLabel,
        line: [p.categoryLabel, p.teamLabel, p.requestedBy ? `raised by ${p.requestedBy}` : '', day(p.createdAt)].filter(Boolean).join(' · '),
        amount: p.rupeesPending && p.foreignAmount != null ? `${p.currency ?? ''} ${p.foreignAmount.toLocaleString('en-IN')}`.trim() : rupees(p.amount),
        open: () => router.push({ pathname: '/payments/[id]', params: { id: p.id } }),
      })),
    };
  }
  const page = await customerMoneyApi.customers(view as MoneyView, o);
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r) => ({
      key: r.key ?? r.id, title: [r.orderNumber, r.customer].filter(Boolean).join(' · '), line: moneyLine(r, view as MoneyView, day),
      amount: r.amount === null ? 'Not set yet' : rupees(r.amount), label: r.statusLabel, status: r.status,
      open: () => router.push({ pathname: '/customer-money/[id]', params: { id: r.id } }),
    })),
  };
}

export default function AllPayments() {
  const qc = useQueryClient();
  const [view, setView] = useState<AllView>('out');
  const [status, setStatus] = useState(ALL_STATUSES.out[0].value);
  const choices = useQuery({ queryKey: ['filter-choices', 'allPayments'], queryFn: () => filterChoices('allPayments'), staleTime: 5 * 60_000 });
  const filters = useListFilters(view === 'out' ? listFilters.payments(choices.data, true, status === 'paid') : listFilters.customerMoney());
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: ALL_PAYMENTS_KEY }));
  const list = useInfiniteQuery({
    queryKey: [...ALL_PAYMENTS_KEY, view, status, filters.query],
    queryFn: ({ pageParam }) => read(view, { status, filters: filters.query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'All payments' }} />
      <T kind="small">To look at only. Accounts and the admin approve, pay and refund.</T>
      <Segmented value={view} onChange={(v) => { setView(v); setStatus(ALL_STATUSES[v][0].value); filters.clear(); }} options={ALL_VIEWS} />
      <ChipRow>{ALL_STATUSES[view].map((s) => <FilterChip key={s.value} label={s.label} on={s.value === status} onPress={() => setStatus(s.value)} />)}</ChipRow>
      <ListFilters list={filters} placeholder={view === 'out' ? 'Number, payee or order' : view === 'refunds' ? 'Order no. or customer' : 'Order no., customer, UTR or amount'} />
      <ResultLine summary={list.data?.pages[0]?.summary} noun={['payment', 'payments']} also={foreignText(list.data?.pages[0]?.summary)} />
      <PagedList query={list} what="All payments" rowsOf={(p) => p.rows} empty={<Empty icon="wallet-outline" title={filters.narrowed ? 'Nothing matches that search' : 'No payments here'} />}
        render={(rows) => (
          <Card style={{ paddingVertical: 4 }}>
            {rows.map((r, i) => (
              <Pressable key={r.key} onPress={r.open} accessibilityRole="button" accessibilityLabel={r.title}>
                <Li last={i === rows.length - 1}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
                      <T kind="bodyBold" style={{ flex: 1 }} numberOfLines={2}>{r.title}</T>
                      <T kind="bodyBold">{r.amount}</T>
                    </View>
                    <T kind="caption">{r.line}</T>
                    <View style={{ flexDirection: 'row' }}><Chip label={r.label} tone={moneyTone(r.status)} /></View>
                  </View>
                </Li>
              </Pressable>
            ))}
          </Card>
        )} />
    </Screen>
  );
}
