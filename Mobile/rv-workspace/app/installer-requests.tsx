/**
 * Installer needed (RV web /team/installer-requests): orders whose customer needs
 * someone to fit the parts. Operations finds the installer and writes the details on
 * the order; the admin oversees.
 *   GET /staff/order-installers?status=needed|found|done&q&cursor   (journey off)
 *   GET /staff/order-installers?tab=mine|open|finished&q&cursor      (journey on)
 * With the installer journey on, GTM and Procurement have the list too: it opens on what
 * is waiting for the person's own team, and each order's steps are done right here (they
 * may not have an order page of their own for it).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { opsApi, type InstallerRequestRow, type InstallerSearch, type InstallerTab } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatDay, formatWhen } from '../src/lib/dates';
import { listFilter, waitingText } from '../src/lib/installerJourney';
import { OrderInstallerCard } from '../src/orders/OrderInstaller';
import { INSTALLER_REQUESTS_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, Field, Screen, Segmented, T } from '../src/ui';
import { ContactButtons } from '../src/ui/Contact';
import { Empty, PagedList } from '../src/ui/kit';
import { useInstallerJourney } from '../src/work/useInstallerJourney';
import { useDebounced } from '../src/ui/useDebounced';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

const TABS: { value: InstallerSearch; label: string; empty: string }[] = [
  { value: 'needed', label: 'To find', empty: 'No order is waiting for an installer' },
  { value: 'found', label: 'Found', empty: 'No installer is waiting to do a fitting' },
  { value: 'done', label: 'Done', empty: 'No fitting is marked done yet' },
];
const TEAM_TABS: { value: InstallerTab; label: string; empty: string }[] = [
  { value: 'mine', label: 'My team', empty: 'Nothing is waiting for your team' },
  { value: 'open', label: 'In progress', empty: 'No installation is in progress' },
  { value: 'finished', label: 'Finished', empty: 'No installation is finished yet' },
];

function Row({ r, open, onToggle }: { r: InstallerRequestRow; open: boolean; onToggle: () => void }) {
  const i = r.request.installer;
  const press = r.journey ? onToggle : () => router.push({ pathname: '/orders/[id]', params: { id: r.id, list: 'processing' } });
  return (
    <View style={{ gap: spacing.sm }}>
      <Pressable onPress={press} accessibilityRole="button" accessibilityState={r.journey ? { expanded: open } : undefined} accessibilityLabel={`Order ${r.orderNumber}, ${r.customer.name}`}>
        <Card style={{ gap: 4 }}>
          <T kind="bodyBold">{r.orderNumber} · {r.customer.name}</T>
          <T kind="small" numberOfLines={2}>{[r.city, r.items.join(', ')].filter(Boolean).join(' · ')}</T>
          {r.request.note ? <T numberOfLines={3}>{r.request.note}</T> : null}
          {i ? <T kind="small">{[`Installer: ${i.name}`, i.date ? formatDay(i.date) : ''].filter(Boolean).join(' · ')}</T> : null}
          {r.journey?.waiting.map((w) => <T key={w.key} kind="small">{waitingText(w)}</T>)}
          <T kind="caption">Marked by {r.request.neededBy} · {formatWhen(r.request.neededAt)}</T>
        </Card>
      </Pressable>
      {open ? (
        <>
          {r.customer.phone ? <T kind="label">Customer: {r.customer.name}</T> : null}
          <ContactButtons phone={r.customer.phone} />
          <OrderInstallerCard orderId={r.id} />
        </>
      ) : null}
    </View>
  );
}

export default function InstallerRequests() {
  const qc = useQueryClient();
  const journey = useInstallerJourney(useAccess());
  const [status, setStatus] = useState<InstallerSearch>('needed');
  const [tab, setTab] = useState<InstallerTab>('mine');
  const [open, setOpen] = useState('');
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 350);
  const query = useInfiniteQuery({
    queryKey: [...INSTALLER_REQUESTS_KEY, journey ? tab : status, term],
    queryFn: ({ pageParam }) => opsApi.installerRequests({ ...listFilter(journey, status, tab), q: term, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
    placeholderData: (before) => before,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: INSTALLER_REQUESTS_KEY }));
  const nothing = journey ? TEAM_TABS.find((t) => t.value === tab)!.empty : TABS.find((t) => t.value === status)!.empty;
  return (
    <Screen {...pull}>
      <T kind="small">{journey ? 'Open an order to do your team’s part. Everyone on the order can see it.' : 'Find an installer, then open the order to write down who it is. Everyone on the order can see it.'}</T>
      {journey ? <Segmented value={tab} onChange={setTab} options={TEAM_TABS} /> : <Segmented value={status} onChange={setStatus} options={TABS} />}
      <Field label="Search" value={q} onChangeText={setQ} placeholder="Order number, customer or phone" autoCorrect={false} />
      <PagedList
        query={query}
        what="Installer needed"
        rowsOf={(p) => p.requests}
        empty={<Empty icon="construct-outline" title={term ? 'Nothing matches' : nothing} />}
        render={(rows) => rows.map((r) => <Row key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? '' : r.id)} />)}
      />
    </Screen>
  );
}
