/** Workflows (RV web /team/workflows): how each of this person's jobs is done, step by step. No server call: the words ship with the app. */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useAccess, useMe } from '../../src/auth/session';
import { useFeatureFlags } from '../../src/featureFlags';
import { findWorkflows, groupWorkflows, myWorkflows } from '../../src/lib/workflowList';
import { spacing } from '../../src/theme';
import { Card, Screen, T } from '../../src/ui';
import { Empty, NavRow } from '../../src/ui/kit';
import { SearchBar } from '../../src/ui/premium';
import { WORKFLOW_ICONS } from '../../src/workflows/icons';

export default function Workflows() {
  const me = useMe();
  const access = useAccess();
  const flags = useFeatureFlags();
  const [query, setQuery] = useState('');
  const mine = useMemo(() => myWorkflows(me, access, flags), [me, access, flags]);
  const found = useMemo(() => findWorkflows(mine, query), [mine, query]);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Workflows' }} />
      <T kind="small">Pick a job to see how it is done, step by step.</T>
      <SearchBar value={query} onChange={setQuery} placeholder="Find a job, e.g. refund or target" />
      {!found.length ? <Empty icon="search-outline" title="No job matches" hint="Try one simple word, like “order” or “leave”." /> : null}
      {groupWorkflows(found).map(([title, list]) => (
        <View key={title} style={{ gap: spacing.sm }}>
          <T kind="label">{title}</T>
          <Card style={{ paddingVertical: 0 }}>
            {list.map((w, i) => (
              <NavRow key={w.id} icon={WORKFLOW_ICONS[w.icon]} label={w.title} hint={`${w.steps.length} steps`} last={i === list.length - 1}
                onPress={() => router.push({ pathname: '/workflows/[id]', params: { id: w.id } })} />
            ))}
          </Card>
        </View>
      ))}
    </Screen>
  );
}
