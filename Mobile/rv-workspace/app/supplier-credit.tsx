/**
 * Supplier credit (RV web Payments → "Supplier credit") — what suppliers owe us:
 * refunds for cancelled orders, less what they paid back or we used on their
 * next payment. Read only here.
 *   GET /suppliers/credit/owing     one row per supplier and currency (the server's balances; a bounded list)
 * Accounts and procurement (the server's maySeeCredit). Credit is used on a
 * payment with the "Use supplier credit" tick when it is raised; accounts
 * approve refunds and credit entries on "Waiting for approval". Adding a credit
 * entry, recording a supplier refund with its proof, corrections and write-offs
 * stay on RV web.
 */
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, moneyApi } from '../src/api';
import { useAccess } from '../src/auth/session';
import { SUPPLIER_CREDIT_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, ErrorState, Screen, T } from '../src/ui';
import { Empty, ListSkeleton } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

export default function SupplierCredit() {
  const access = useAccess();
  const q = useQuery({ queryKey: [...SUPPLIER_CREDIT_KEY, 'owing'], queryFn: () => moneyApi.creditOwing() });
  const pull = usePullRefresh(() => q.refetch());
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Supplier credit' }} />
      <T kind="small">What suppliers owe us. Tick “Use supplier credit” when you raise their next payment and the server takes it off the bill.</T>
      {access.approvals ? <Button label="Refunds and credit waiting for approval" icon="shield-checkmark-outline" onPress={() => router.push({ pathname: '/approvals', params: { tab: 'credit' } })} /> : null}
      {q.isPending ? <ListSkeleton /> : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !q.data?.suppliers.length ? (
        <Empty title="No supplier owes us anything" hint="A refund due after a cancelled order shows here." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {q.data.suppliers.map((s) => (
            <Card key={`${s.supplier.id}-${s.currency}`} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
                <T kind="bodyBold" style={{ flex: 1 }}>{s.supplier.name}</T>
                <T kind="h2">{s.owedText}</T>
              </View>
              {s.pending ? <T kind="caption" style={{ color: colors.warn }}>Waiting for accounts: {s.pendingText}</T> : null}
            </Card>
          ))}
          {q.data.capped ? <T kind="caption" style={{ textAlign: 'center' }}>Showing the first suppliers only — the full list and the report are on RV web.</T> : null}
        </View>
      )}
    </Screen>
  );
}
