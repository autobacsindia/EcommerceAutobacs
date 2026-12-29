/** Approved supplier payments, one row per account to pay (RV web SupplierPayQueue): the admin opens one, ticks its bills and records ONE transfer. */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { errorMessage, payReportsApi } from '../../../src/api';
import { rupees } from '../../../src/lib/format';
import { Card, ErrorState, Screen, T } from '../../../src/ui';
import { FilterRow, FilterSelect } from '../../../src/ui/FilterSelect';
import { Empty, ListSkeleton, NavRow } from '../../../src/ui/kit';
import { SearchBar } from '../../../src/ui/premium';
import { useDebounced } from '../../../src/ui/useDebounced';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { PAY_BATCH_KEY } from '../../../src/work/keys';

const SORTS = [{ value: 'oldest', label: 'Waiting longest first' }, { value: 'total_desc', label: 'Most to pay first' }, { value: 'count_desc', label: 'Most payments first' }, { value: 'name', label: 'Supplier name A to Z' }];
const PAID_TO = [{ value: 'bank', label: 'Bank account' }, { value: 'upi', label: 'UPI' }];

export default function PayMany() {
  const [text, setText] = useState('');
  const [method, setMethod] = useState('');
  const [sort, setSort] = useState('');
  const q = useDebounced(text.trim());
  const list = useQuery({ queryKey: [...PAY_BATCH_KEY, 'list', q, method, sort], queryFn: () => payReportsApi.groups({ q, method, sort }), refetchInterval: 60_000, placeholderData: keepPreviousData });
  const groups = list.data?.groups ?? [];
  const s = list.data?.summary;
  return (
    <Screen {...usePullRefresh(list.refetch)}>
      <Stack.Screen options={{ title: 'Pay many in one transfer' }} />
      <T kind="caption">Rupee payments only. A bill in another currency is paid on its own from Payments.</T>
      <SearchBar value={text} onChange={setText} placeholder="Supplier, UPI ID, bank, PR or order no., amount" />
      <FilterRow active={!!(method || sort)} onClear={() => { setMethod(''); setSort(''); }}>
        <FilterSelect label="Paid to" allLabel="Bank or UPI" value={method} onChange={setMethod} options={PAID_TO} />
        <FilterSelect label="Sort" allLabel="Newest first" value={sort} onChange={setSort} options={SORTS} />
      </FilterRow>
      {s ? <T kind="small">{s.count} supplier{s.count === 1 ? '' : 's'}, {rupees(s.total)}{s.onHoldTotal ? `. ${rupees(s.onHoldTotal)} on hold is not counted` : ''}</T> : null}
      {list.data?.truncated ? <T kind="caption">Showing the oldest 500 supplier payments. Pay some to see the rest.</T> : null}
      {list.isPending ? <ListSkeleton /> : list.error && !list.data ? <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : !groups.length ? (
        <Empty title={q || method ? 'No supplier to pay matches' : 'No approved supplier payments to pay'} />
      ) : (
        <Card style={{ paddingVertical: 0 }}>
          {groups.map((g, i) => (
            <NavRow key={g.id} icon="business-outline" label={`${g.name}: ${rupees(g.total)}`} last={i === groups.length - 1}
              hint={[g.destination, `${g.count - g.onHold} to pay`, g.onHold ? `${g.onHold} on hold` : '', g.bankNotice ? 'bank details changed recently' : ''].filter(Boolean).join(' · ')}
              onPress={() => router.push({ pathname: '/payments/pay-many/[id]', params: { id: g.id } })} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
