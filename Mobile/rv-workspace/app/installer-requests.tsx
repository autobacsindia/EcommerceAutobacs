/**
 * Installer needed (RV web /team/installer-requests): orders whose customer needs
 * someone to fit the parts. Operations finds the installer by hand and writes the
 * details on the order; the admin oversees.
 *   GET /staff/order-installers?status=needed|found|done&q&cursor
 */
import { useState } from 'react';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { opsApi, type InstallerRequestRow, type InstallerSearch } from '../src/api';
import { formatDay, formatWhen } from '../src/lib/dates';
import { INSTALLER_REQUESTS_KEY } from '../src/work/keys';
import { Card, Field, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

const TABS: { value: InstallerSearch; label: string; empty: string }[] = [
  { value: 'needed', label: 'To find', empty: 'No order is waiting for an installer' },
  { value: 'found', label: 'Found', empty: 'No installer is waiting to do a fitting' },
  { value: 'done', label: 'Done', empty: 'No fitting is marked done yet' },
];

function Row({ r }: { r: InstallerRequestRow }) {
  const i = r.request.installer;
  return (
    <Pressable onPress={() => router.push({ pathname: '/orders/[id]', params: { id: r.id, list: 'processing' } })} accessibilityRole="button" accessibilityLabel={`Order ${r.orderNumber}, ${r.customer.name}`}>
      <Card style={{ gap: 4 }}>
        <T kind="bodyBold">{r.orderNumber} · {r.customer.name}</T>
        <T kind="small" numberOfLines={2}>{[r.city, r.items.join(', ')].filter(Boolean).join(' · ')}</T>
        {r.request.note ? <T numberOfLines={3}>{r.request.note}</T> : null}
        {i ? <T kind="small">{[`Installer: ${i.name}`, i.date ? formatDay(i.date) : ''].filter(Boolean).join(' · ')}</T> : null}
        <T kind="caption">Marked by {r.request.neededBy} · {formatWhen(r.request.neededAt)}</T>
      </Card>
    </Pressable>
  );
}

export default function InstallerRequests() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<InstallerSearch>('needed');
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 350);
  const query = useInfiniteQuery({
    queryKey: [...INSTALLER_REQUESTS_KEY, status, term],
    queryFn: ({ pageParam }) => opsApi.installerRequests({ status, q: term, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: INSTALLER_REQUESTS_KEY }));
  return (
    <Screen {...pull}>
      <T kind="small">Find an installer, then open the order to write down who it is. Everyone on the order can see it.</T>
      <Segmented value={status} onChange={setStatus} options={TABS} />
      <Field label="Search" value={q} onChangeText={setQ} placeholder="Order number, customer or phone" autoCorrect={false} />
      <PagedList
        query={query}
        what="Installer needed"
        rowsOf={(p) => p.requests}
        empty={<Empty icon="construct-outline" title={term ? 'Nothing matches' : TABS.find((t) => t.value === status)!.empty} />}
        render={(rows) => rows.map((r) => <Row key={r.id} r={r} />)}
      />
    </Screen>
  );
}
