/**
 * Installers — RV web /team/installers (app/admin/installers/page.tsx): the
 * fitting partners on the website's installer map and in the customer app.
 * Operations adds and edits them; only the admin deletes (the API enforces both).
 *   GET /installers/admin?limit=50&status&q&cursor
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { opsApi } from '../../src/api';
import type { InstallerRow, InstallerStatus } from '../../src/lib/installerForm';
import { INSTALLERS_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, Field, Screen, Segmented, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

const STATUS: { value: InstallerStatus; label: string }[] = [{ value: 'all', label: 'All' }, { value: 'active', label: 'On website' }, { value: 'inactive', label: 'Hidden' }];

function Row({ r }: { r: InstallerRow }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/installers/[id]', params: { id: r._id } })} accessibilityRole="button" accessibilityLabel={r.name}>
      <Card style={{ gap: 2 }}>
        <T kind="bodyBold">{r.name}</T>
        <T kind="small">{[r.city, r.state].filter(Boolean).join(', ')} {r.pincode}{r.phone ? ` · ${r.phone}` : ''}</T>
        <T kind="caption">/installers/{r.slug}</T>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
          <Chip label={r.isActive ? 'On website' : 'Hidden'} tone={r.isActive ? 'ok' : 'grey'} />
          {r.isDemo ? <Chip label="Demo" tone="warn" /> : null}
        </View>
      </Card>
    </Pressable>
  );
}

export default function Installers() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<InstallerStatus>('all');
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 350);
  const query = useInfiniteQuery({
    queryKey: [...INSTALLERS_KEY, 'list', status, term],
    queryFn: ({ pageParam }) => opsApi.installers({ status, q: term, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const total = query.data?.pages[0]?.summary;
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: INSTALLERS_KEY }));
  return (
    <Screen {...pull}>
      <T kind="small">Fitting partners on the website’s installer map and in the customer app.</T>
      <Button label="Add installer" variant="primary" icon="add-circle-outline" onPress={() => router.push({ pathname: '/installers/[id]', params: { id: 'new' } })} />
      <Field label="Search" value={q} onChangeText={setQ} placeholder="Name, city, state or pincode" autoCorrect={false} />
      <Segmented value={status} onChange={setStatus} options={STATUS} />
      {typeof total === 'number' ? <T kind="caption" style={{ marginTop: spacing.xs }}>{total} installer{total === 1 ? '' : 's'}</T> : null}
      <PagedList
        query={query}
        what="Installers"
        rowsOf={(p) => p.items}
        empty={<Empty icon="location-outline" title="No installers here" hint="Use Add installer to put one on the map." />}
        render={(rows) => rows.map((r) => <Row key={r._id} r={r} />)}
      />
    </Screen>
  );
}
