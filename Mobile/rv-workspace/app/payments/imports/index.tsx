/** Overseas purchases and where each one is (GET /import-shipments): RV web's Imports tab. */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { importsApi } from '../../../src/api';
import { IMPORT_MODES, IMPORT_STAGES } from '../../../src/api/imports';
import { formatWhen } from '../../../src/lib/dates';
import { Card, Screen } from '../../../src/ui';
import { FilterRow, FilterSelect } from '../../../src/ui/FilterSelect';
import { Empty, NavRow, PagedList } from '../../../src/ui/kit';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { IMPORTS_KEY } from '../../../src/work/keys';

export default function Imports() {
  const [stage, setStage] = useState('');
  const [mode, setMode] = useState('');
  const q = useInfiniteQuery({
    queryKey: [...IMPORTS_KEY, 'list', stage, mode], queryFn: ({ pageParam }) => importsApi.list(stage, mode, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen {...usePullRefresh(q.refetch)}>
      <Stack.Screen options={{ title: 'Imports' }} />
      <FilterRow active={!!(stage || mode)} onClear={() => { setStage(''); setMode(''); }}>
        <FilterSelect label="Stage" allLabel="Every stage" value={stage} onChange={setStage} options={[...IMPORT_STAGES]} />
        <FilterSelect label="By" allLabel="Air and sea" value={mode} onChange={setMode} options={[...IMPORT_MODES]} />
      </FilterRow>
      <PagedList query={q} what="Imports" rowsOf={(p) => p.shipments}
        empty={<Empty icon="airplane-outline" title={stage || mode ? 'No imports at this stage' : 'No imports yet'} hint="Procurement opens a supplier payment and chooses “Track as import”." />}
        render={(rows) => (
          <Card style={{ paddingVertical: 0 }}>
            {rows.map((s, i) => (
              <NavRow key={s.id} icon={s.mode === 'sea' ? 'boat-outline' : 'airplane-outline'} label={`${s.number}: ${s.stageLabel}`} last={i === rows.length - 1}
                hint={[s.itemNames.join(', '), s.order?.number, s.trackingNumber, `since ${formatWhen(s.stageAt)}`].filter(Boolean).join(' · ')}
                onPress={() => router.push({ pathname: '/payments/imports/[id]', params: { id: s.id, number: s.number } })} />
            ))}
          </Card>
        )} />
    </Screen>
  );
}
