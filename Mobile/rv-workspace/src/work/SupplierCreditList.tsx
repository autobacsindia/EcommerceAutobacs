/** One supplier's credit (RV web's "Credit" on a supplier): what they owe us and every entry, to look at only. */
import { View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { errorMessage, moneyApi } from '../api';
import { formatDay } from '../lib/dates';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { SUPPLIER_CREDIT_KEY } from './keys';

export function SupplierCreditList({ supplierId }: { supplierId: string }) {
  const q = useInfiniteQuery({
    queryKey: [...SUPPLIER_CREDIT_KEY, 'supplier', supplierId],
    queryFn: ({ pageParam }) => moneyApi.supplierCredit(supplierId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  if (q.isPending) return <T kind="small">Loading credit…</T>;
  if (!q.data) {
    return (
      <View style={{ gap: 4 }}>
        <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T>
        <Button label="Try again" onPress={() => void q.refetch()} />
      </View>
    );
  }
  const entries = q.data.pages.flatMap((p) => p.entries);
  return (
    <View style={{ gap: spacing.sm }}>
      {(q.data.pages[0].balances ?? []).map((b) => <T key={b.currency} kind="bodyBold">Owes us {b.owedText}{b.pending ? ` · ${b.pendingText} waiting for approval` : ''}</T>)}
      {entries.length ? null : <T kind="small">No credit entries with this supplier.</T>}
      {entries.map((e) => (
        <View key={e.id} style={{ gap: 2 }}>
          <T kind="body">{e.kindLabel} {e.amountText}</T>
          <T kind="caption">{[e.statusLabel, e.order && `Order ${e.order.number}`, e.paymentRequest?.number, e.reference && `Ref ${e.reference}`, e.date && formatDay(e.date.slice(0, 10)), e.createdByName].filter(Boolean).join(' · ')}</T>
          {e.note ? <T kind="small">{e.note}</T> : null}
        </View>
      ))}
      {q.error ? <T kind="small" style={{ color: colors.warn }}>{errorMessage(q.error)}</T> : null}
      {q.hasNextPage ? <Button label="Show older" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
    </View>
  );
}
