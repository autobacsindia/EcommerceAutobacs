/**
 * Supplier credit (RV web Payments, "Supplier credit"): what suppliers owe us.
 *   GET /suppliers/credit/owing     one row per supplier and currency (the server's balances; a bounded list)
 *   GET /suppliers/credit/pending   entries waiting for accounts
 * Accounts and procurement (the server's maySeeCredit). Tap a supplier for every entry,
 * and to add one or write off (supplier-ledger/[id]). The CSV report is on RV web.
 */
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { errorMessage, moneyApi, supplierLedgerApi } from '../src/api';
import { LedgerEntryCard } from '../src/payments/LedgerEntryCard';
import { SUPPLIER_CREDIT_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, ErrorState, Screen, T } from '../src/ui';
import { Empty, ListSkeleton, NavRow, PagedList } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

export default function SupplierCredit() {
  const q = useQuery({ queryKey: [...SUPPLIER_CREDIT_KEY, 'owing'], queryFn: () => moneyApi.creditOwing() });
  const pending = useInfiniteQuery({
    queryKey: [...SUPPLIER_CREDIT_KEY, 'pending'], queryFn: ({ pageParam }) => supplierLedgerApi.pending(pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextAfter,
  });
  const pull = usePullRefresh(q.refetch, pending.refetch);
  const rows = q.data?.suppliers ?? [];
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Supplier credit' }} />
      <T kind="small">What suppliers owe us. Tick “Use supplier credit” when you raise their next payment and the server takes it off the bill.</T>
      <T kind="label">Suppliers who owe us</T>
      {q.isPending ? <ListSkeleton /> : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !rows.length ? (
        <Empty title="No supplier owes us anything" hint="A refund due after a cancelled order shows here." />
      ) : (
        <Card style={{ paddingVertical: 0 }}>
          {rows.map((s, i) => (
            <NavRow key={`${s.supplier.id}-${s.currency}`} icon="business-outline" label={`${s.supplier.name}: ${s.owedText}`} last={i === rows.length - 1}
              hint={s.pending ? `Waiting for accounts: ${s.pendingText}` : undefined} onPress={() => router.push({ pathname: '/supplier-ledger/[id]', params: { id: s.supplier.id } })} />
          ))}
        </Card>
      )}
      {q.data?.capped ? <T kind="caption" style={{ textAlign: 'center' }}>Showing the first suppliers only. Open any other supplier from Suppliers. The report is on RV web.</T> : null}
      <T kind="label">Waiting for accounts</T>
      <PagedList query={pending} what="Supplier credit" rowsOf={(p) => p.entries} empty={<Empty title="Nothing waiting" />}
        render={(list) => <View style={{ gap: spacing.sm }}>{list.map((e) => <LedgerEntryCard key={e.id} e={e} showSupplier />)}</View>} />
    </Screen>
  );
}
