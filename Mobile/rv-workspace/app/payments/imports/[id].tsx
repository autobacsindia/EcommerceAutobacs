import { Stack, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ImportTracker } from '../../../src/payments/ImportTracker';
import { Screen } from '../../../src/ui';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { IMPORTS_KEY } from '../../../src/work/keys';

export default function ImportOne() {
  const { id, number } = useLocalSearchParams<{ id: string; number?: string }>();
  const qc = useQueryClient();
  return (
    <Screen {...usePullRefresh(() => qc.invalidateQueries({ queryKey: IMPORTS_KEY }))}>
      <Stack.Screen options={{ title: number || 'Import' }} />
      <ImportTracker id={id} />
    </Screen>
  );
}
