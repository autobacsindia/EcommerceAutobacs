/**
 * "Suppliers owe us" (RV web Returns): money suppliers promised on returns and have
 * not paid yet. GET /staff/returns/suppliers-owe-us, for accounts, procurement and the
 * admin. The totals per supplier and the line over the list are the server's. To look
 * at only: a row opens the return, where the money is confirmed.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { queuesApi } from '../api';
import { formatDay, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { listFilters } from '../lib/listFilters';
import { SETTLEMENT_LABEL } from '../lib/supply';
import { colors, spacing } from '../theme';
import { Card, Chip, T } from '../ui';
import { ListFilters, ResultLine, useListFilters } from '../ui/ListFilters';
import { Empty, PagedList } from '../ui/kit';
import { Pressable } from '../ui/selectable';
import { RETURNS_KEY } from './keys';

export function SuppliersOwe() {
  const list = useListFilters(listFilters.suppliersOwe());
  const [supplier, setSupplier] = useState('');
  const filters = { ...list.query, ...(supplier ? { supplier } : {}) };
  const query = useInfiniteQuery({
    queryKey: [...RETURNS_KEY, 'owed', filters],
    queryFn: ({ pageParam }) => queuesApi.suppliersOwe(pageParam, filters),
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const first = query.data?.pages[0];
  const narrowed = list.narrowed || !!supplier;
  return (
    <>
      {first?.totals?.map((t) => {
        const on = supplier === t.supplierName;
        return (
          <Pressable key={t.supplierName} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${t.supplierName}, ${rupees(t.amount)} owed`} onPress={() => setSupplier(on ? '' : t.supplierName)}>
            <Card style={{ gap: 2, borderWidth: 1, borderColor: on ? colors.primary : colors.line }}>
              <T kind="bodyBold">{t.supplierName}</T>
              <T kind="small">{rupees(t.amount)} owed · {t.claims} claim{t.claims === 1 ? '' : 's'}{on ? ' · showing only these, press again for all' : ''}</T>
            </Card>
          </Pressable>
        );
      })}
      <ListFilters list={list} placeholder="Supplier, return no., credit note no., PR no., amount" />
      <ResultLine summary={first?.summary} noun={['claim', 'claims']} />
      <PagedList
        query={query}
        what="Suppliers owe us"
        rowsOf={(p) => p.items}
        empty={<Empty icon="cash-outline" title={narrowed ? 'Nothing owed matches' : 'No supplier owes us anything right now'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((r) => (
              <Pressable key={r.claimId} accessibilityRole="button" accessibilityLabel={`Return ${r.returnRef}, ${r.supplierName}`} onPress={() => router.push({ pathname: '/return/[id]', params: { id: r.returnId } })}>
                <Card style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
                    <T kind="bodyBold" style={{ flex: 1 }}>{r.supplierName}</T>
                    <T kind="bodyBold">{rupees(r.amount)}</T>
                  </View>
                  <T kind="small">{[r.kind ? SETTLEMENT_LABEL[r.kind] ?? r.kind : '', r.reference, r.promisedAt ? `promised ${formatDay(istDate(new Date(r.promisedAt)))}` : ''].filter(Boolean).join(' · ')}</T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {r.ageDays != null ? <Chip label={`Waiting ${r.ageDays} day${r.ageDays === 1 ? '' : 's'}`} tone={r.ageDays > 30 ? 'bad' : 'grey'} /> : null}
                    <T kind="caption">{[r.returnRef, r.paymentRequestRef].filter(Boolean).join(' · ')}</T>
                  </View>
                </Card>
              </Pressable>
            ))}
          </View>
        )}
      />
    </>
  );
}
