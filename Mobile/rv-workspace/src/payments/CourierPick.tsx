/** Pick a saved courier partner, or an order, for a courier expense. The server searches; nothing is typed in by hand. */
import { useState } from 'react';
import { View } from 'react-native';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { errorMessage, opsApi } from '../api';
import type { OrderMatch } from '../api/ops';
import { rupees } from '../lib/format';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { FilterChip, SearchBar } from '../ui/premium';
import { useDebounced } from '../ui/useDebounced';
import { COURIERS_KEY } from '../work/keys';

const wrap = { flexDirection: 'row', flexWrap: 'wrap', gap: 6 } as const;

function Picked({ text, onChange }: { text: string; onChange: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <T kind="bodyBold" style={{ flex: 1 }}>{text}</T>
      <Button label="Change" variant="ghost" onPress={onChange} />
    </View>
  );
}

export function CourierPick({ picked, onPick }: { picked: { id: string; name: string } | null; onPick: (p: { id: string; name: string } | null) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const list = useInfiniteQuery({
    queryKey: [...COURIERS_KEY, 'search', q], enabled: !picked,
    queryFn: ({ pageParam }) => opsApi.couriers('active', pageParam, q),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextAfter,
  });
  if (picked) return <Picked text={picked.name} onChange={() => onPick(null)} />;
  const partners = list.data?.pages.flatMap((p) => p.partners) ?? [];
  return (
    <View style={{ gap: spacing.sm }}>
      <SearchBar value={text} onChange={setText} placeholder="Search courier partners" />
      {list.isPending ? <T kind="caption">Loading…</T> : null}
      {list.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(list.error)}</T> : null}
      <View style={wrap}>{partners.map((p) => <FilterChip key={p.id} label={p.name} on={false} onPress={() => onPick({ id: p.id, name: p.name })} />)}</View>
      {list.hasNextPage ? <Button label="Show more" loading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} /> : null}
      {list.isSuccess && !partners.length ? <T kind="small">{q ? `No courier partner matches “${q}”.` : 'No courier partners saved yet.'} Add one in Courier partners.</T> : null}
    </View>
  );
}

export function OrderPick({ picked, onPick }: { picked: { id: string; number: string } | null; onPick: (o: OrderMatch | null) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const search = useQuery({ queryKey: ['order-lookup', q], queryFn: () => opsApi.orderLookup(q), enabled: q.length >= 2 && !picked, staleTime: 30_000 });
  if (picked) return <Picked text={`Order ${picked.number}`} onChange={() => onPick(null)} />;
  return (
    <View style={{ gap: spacing.sm }}>
      <SearchBar value={text} onChange={setText} placeholder="Order number, customer name or phone" />
      {search.isFetching ? <T kind="caption">Searching…</T> : null}
      {search.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(search.error)}</T> : null}
      {(search.data ?? []).map((o) => (
        <Button key={o.id} label={[o.number, o.customer, o.total != null ? rupees(o.total) : ''].filter(Boolean).join(' · ')} onPress={() => onPick(o)} />
      ))}
      {search.isSuccess && !search.data.length ? <T kind="small">No order found. Write its number in Remarks.</T> : null}
    </View>
  );
}
