/**
 * Supplier enquiries (GET /supplier-enquiries?status=…) — procurement: what
 * was asked, how many suppliers got it and how many replied. A row opens the
 * enquiry (app/enquiry/[id].tsx): send on WhatsApp, see quotes, close, reopen.
 * "New enquiry" and Edit open app/enquiry/edit/[id].tsx.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type EnquiryRow, type EnquiryStatus } from '../src/api';
import { formatDay, formatWhen } from '../src/lib/dates';
import { ENQUIRIES_KEY } from '../src/work/keys';
import { Button, Card, Chip, Li, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { PressScale } from '../src/ui/premium';

function Row({ e, last }: { e: EnquiryRow; last: boolean }) {
  const shown = e.items.slice(0, 3).map((i) => `${i.name} ×${i.qty}${i.unit ? ` ${i.unit}` : ''}`).join(', ');
  return (
    <PressScale accessibilityLabel={`Enquiry ${e.ref}`} onPress={() => router.push({ pathname: '/enquiry/[id]', params: { id: e.id } })}>
    <Li last={last}>
      <View style={{ flex: 1, gap: 4 }}>
        <T kind="bodyBold">{e.ref}{e.createdByName ? ` · ${e.createdByName}` : ''}</T>
        <T kind="small" numberOfLines={2}>{shown}{e.itemCount > 3 ? ` +${e.itemCount - 3} more` : ''}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={`${e.repliedCount}/${e.supplierCount} replied`} tone={e.repliedCount ? 'ok' : 'warn'} />
          {e.sentCount < e.supplierCount ? <Chip label={`${e.supplierCount - e.sentCount} not sent`} tone="warn" /> : null}
          <T kind="caption">{[e.neededBy ? `needed ${formatDay(e.neededBy.slice(0, 10))}` : null, formatWhen(e.createdAt)].filter(Boolean).join(' · ')}</T>
        </View>
      </View>
    </Li>
    </PressScale>
  );
}

export default function Enquiries() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<EnquiryStatus>('open');
  const list = useListFilters([]);
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...ENQUIRIES_KEY, status, list.query],
    queryFn: ({ pageParam }) => queuesApi.enquiries(status, pageParam, list.query),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: ENQUIRIES_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Supplier enquiries' }} />
      <Button label="New enquiry" icon="add" variant="primary" onPress={() => router.push({ pathname: '/enquiry/edit/[id]', params: { id: 'new' } })} />
      <Segmented
        value={status}
        onChange={setStatus}
        options={[{ value: 'open', label: 'Open' }, { value: 'sent', label: 'Sent' }, { value: 'replied', label: 'Replied' }, { value: 'closed', label: 'Closed' }]}
      />
      <ListFilters list={list} placeholder="Enquiry no., product or supplier" />
      <PagedList
        query={query}
        what="Supplier enquiries"
        rowsOf={(p) => p.enquiries}
        empty={<Empty icon="chatbox-ellipses-outline" title={list.narrowed ? 'No enquiries match' : 'No enquiries here'} />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((e, i) => <Row key={e.id} e={e} last={i === rows.length - 1} />)}</Card>}
      />
    </Screen>
  );
}
