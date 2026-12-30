/** "We owe suppliers" (GET /supplier-bills): RV web's SupplierBills tab. What we owe each supplier, when it is due, and what is overdue. Every figure is the server's. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { errorMessage, supplierBillsApi, type SupplierBill } from '../../../src/api';
import { BILL_VIEWS, billDue, type BillView } from '../../../src/api/supplierBills';
import { useAccess } from '../../../src/auth/session';
import { formatDay } from '../../../src/lib/dates';
import { rupees } from '../../../src/lib/format';
import { Problem } from '../../../src/payments/parts';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, Chip, Screen, T } from '../../../src/ui';
import { Empty, NavRow, PagedList } from '../../../src/ui/kit';
import { ChipRow, FilterChip } from '../../../src/ui/premium';
import { Pressable } from '../../../src/ui/selectable';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { SUPPLIER_BILLS_KEY } from '../../../src/work/keys';

function BillCard({ b }: { b: SupplierBill }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/payments/bills/[id]', params: { id: b.id } })} accessibilityRole="button" accessibilityLabel={`Open bill ${b.number} from ${b.supplier.name}`}>
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{b.supplier.name}</T>
          <T kind="bodyBold">{b.owed == null ? 'Amount not known' : rupees(b.owed)}</T>
        </View>
        <T kind="caption">{b.billNumber ? `Bill ${b.billNumber}` : 'No bill number yet'} · {b.number}{b.amount != null ? ` · of ${rupees(b.amount)}` : ''}</T>
        <T kind="small" style={{ color: b.overdue ? colors.bad : colors.muted }}>{b.dueDate ? `Due ${formatDay(b.dueDate)}` : 'No due date'}{billDue(b) ? ` · ${billDue(b)}` : ''}</T>
        {b.waiting > 0 ? <T kind="small">{rupees(b.waiting)} waiting for approval or payment</T> : null}
        <View style={{ flexDirection: 'row' }}><Chip label={b.stateLabel} tone={b.state === 'paid' ? 'ok' : b.overdue ? 'bad' : b.state === 'part_paid' ? 'info' : 'grey'} /></View>
      </Card>
    </Pressable>
  );
}

export default function SupplierBills() {
  const canAdd = useAccess().supplierEdit; // procurement and the admin; the server checks again
  const [view, setView] = useState<BillView>('owed');
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const owed = useQuery({ queryKey: [...SUPPLIER_BILLS_KEY, 'by-supplier'], queryFn: () => supplierBillsApi.owed() });
  const query = useInfiniteQuery({
    queryKey: [...SUPPLIER_BILLS_KEY, 'list', view, supplier?.id ?? ''], queryFn: ({ pageParam }) => supplierBillsApi.list(view, supplier?.id ?? '', pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  const summary = query.data?.pages[0]?.summary;
  return (
    <Screen {...usePullRefresh(owed.refetch, query.refetch)}>
      <Stack.Screen options={{ title: 'Bills we owe suppliers' }} />
      {canAdd ? <Button label="Add a bill" variant="primary" icon="add-circle-outline" onPress={() => router.push('/payments/bills/form')} /> : null}
      <Problem text={owed.error ? errorMessage(owed.error) : ''} />
      {owed.data ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">We owe {rupees(owed.data.total.owed)}</T>
          {owed.data.total.overdue > 0 ? <T kind="small" style={{ color: colors.bad }}>{rupees(owed.data.total.overdue)} is overdue</T> : null}
          {owed.data.suppliers.map((s, i) => (
            <NavRow key={s.id} icon="business-outline" label={`${s.name}: ${rupees(s.owed)}`} last={i === owed.data.suppliers.length - 1}
              hint={[`${s.bills} bill${s.bills === 1 ? '' : 's'}`, s.noAmountBills ? `${s.noAmountBills} with the amount not known` : '', s.overdue > 0 ? `${rupees(s.overdue)} overdue` : s.nextDue ? `next due ${formatDay(s.nextDue)}` : ''].filter(Boolean).join(' · ')}
              onPress={() => setSupplier(supplier?.id === s.id ? null : { id: s.id, name: s.name })} />
          ))}
        </Card>
      ) : null}
      <ChipRow>
        {supplier ? <FilterChip label={`Only ${supplier.name}`} icon="close-outline" on onPress={() => setSupplier(null)} /> : null}
        {BILL_VIEWS.map((v) => <FilterChip key={v.value} label={v.label} on={view === v.value} onPress={() => setView(v.value)} />)}
      </ChipRow>
      {summary ? <T kind="caption">{summary.count}{summary.capped ? '+' : ''} bill{summary.count === 1 ? '' : 's'}{summary.owed != null && view !== 'paid' && view !== 'cancelled' ? ` · ${rupees(summary.owed)} owed` : ''}</T> : null}
      <PagedList query={query} what="Supplier bills" rowsOf={(p) => p.bills} empty={<Empty icon="receipt-outline" title="No bills here" />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((b) => <BillCard key={b.id} b={b} />)}</View>} />
    </Screen>
  );
}
