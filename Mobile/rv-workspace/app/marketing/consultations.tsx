/**
 * Consultations (RV web: /team/marketing/consultation) — specialist consultation
 * requests from the website. The marketing team and the admin.
 *   GET   /consultation/admin?page=&limit=15&status=&search=   the server pages by number, with tab counts
 *   PATCH /consultation/admin/:id/status { status }
 * A status states the wanted value, so a second press changes nothing more; the
 * list (and the counts) are read again after the server answered. Deleting a
 * request is the admin's, on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type Consultation, type ConsultationStatus } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { formatWhen } from '../../src/lib/dates';
import { CONSULTATIONS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Field, Screen, Segmented, T, type Tone } from '../../src/ui';
import { ContactButtons } from '../../src/ui/Contact';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

type Tab = ConsultationStatus | 'all';
const LABEL: Record<ConsultationStatus, string> = { new: 'New', contacted: 'Contacted', completed: 'Completed', cancelled: 'Cancelled' };
const TONE: Record<ConsultationStatus, Tone> = { new: 'info', contacted: 'warn', completed: 'ok', cancelled: 'grey' };
const STATUSES: ConsultationStatus[] = ['new', 'contacted', 'completed', 'cancelled'];

function Row({ c }: { c: Consultation }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const set = useMutation({
    meta: { haptic: true },
    mutationFn: (status: ConsultationStatus) => marketingApi.setConsultationStatus(c._id, status),
    onSettled: () => qc.invalidateQueries({ queryKey: CONSULTATIONS_KEY }),
    onSuccess: () => setOpen(false),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{c.name}</T>
        <Chip label={LABEL[c.status] ?? c.status} tone={TONE[c.status] ?? 'grey'} />
      </View>
      <T kind="small">{[c.makeModel, c.city].filter(Boolean).join(' · ')}</T>
      {c.upgrades?.length ? <T kind="caption">Wants: {c.upgrades.join(', ')}</T> : null}
      <T kind="caption">
        {[c.mode, [c.preferredDate, c.preferredTime].filter(Boolean).join(' '), `asked ${formatWhen(c.createdAt)}`].filter(Boolean).join(' · ')}
      </T>
      {c.notes ? <T kind="small">{c.notes}</T> : null}
      <ContactButtons phone={c.whatsapp} email={c.email} />
      {set.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(set.error)}</T> : null}
      {open ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {STATUSES.filter((s) => s !== c.status).map((s) => (
            <Button key={s} label={LABEL[s]} loading={set.isPending && set.variables === s} disabled={set.isPending} onPress={() => set.mutate(s)} />
          ))}
          <Button label="Back" variant="ghost" disabled={set.isPending} onPress={() => setOpen(false)} />
        </View>
      ) : (
        <Button label="Change status" icon="swap-horizontal-outline" onPress={() => setOpen(true)} />
      )}
    </Card>
  );
}

export default function Consultations() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('new');
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...CONSULTATIONS_KEY, tab, search],
    queryFn: ({ pageParam }) => marketingApi.consultations({ page: pageParam, status: tab, search }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last.pagination),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CONSULTATIONS_KEY }));
  // The server's own tab counts (first page of whatever is loaded).
  const counts = query.data?.pages[0]?.counts;
  const tabs: { value: Tab; label: string }[] = [
    { value: 'new', label: counts ? `New ${counts.new}` : 'New' },
    { value: 'contacted', label: counts ? `Contacted ${counts.contacted}` : 'Contacted' },
    { value: 'completed', label: 'Completed' },
    { value: 'all', label: 'All' },
  ];
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Consultations' }} />
      <Segmented value={tab} onChange={setTab} options={tabs} />
      <Field label="Search" placeholder="Name, WhatsApp, car, city" value={text} onChangeText={setText} returnKeyType="search" />
      <PagedList
        query={query}
        what="Consultations"
        rowsOf={(p) => p.data}
        empty={<Empty icon="chatbubbles-outline" title={search ? 'No request matches' : 'Nothing here'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <Row key={c._id} c={c} />)}</View>}
      />
    </Screen>
  );
}
