/**
 * Edit a quotation (RV web: /team/sales/quotations/:id/edit). PUT
 * /staff/sales/quotations/:id — saving makes a new version with re-checked
 * prices. Open and expired ones always; an accepted one only while the server's
 * `editAfterAccept.allowed` says nothing is paid. The form always starts from a
 * copy read just now, never from a cached one.
 */
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, salesApi } from '../../../src/api';
import { editState, formFromQuotation } from '../../../src/lib/sales';
import { QuotationFormView } from '../../../src/sales/QuotationFormView';
import { quotationFormKey } from '../../../src/work/keys';
import { colors } from '../../../src/theme';
import { Card, ErrorState, Screen, T } from '../../../src/ui';
import { DetailSkeleton } from '../../../src/ui/kit';

export default function EditQuotation() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const query = useQuery({ queryKey: quotationFormKey(id), queryFn: () => salesApi.quotation(id), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });

  if (query.isPending || (query.isFetching && !query.isFetchedAfterMount)) return <DetailSkeleton />;
  if (query.error && !query.data) return <Screen><ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /></Screen>;
  const q = query.data;
  const edit = editState(q);
  return (
    <Screen>
      <Stack.Screen options={{ title: `Edit ${q.number}` }} />
      {edit.allowed ? (
        // Keyed by the saved copy, so the boxes can never show an older version's values.
        <QuotationFormView key={q.updatedAt ?? `${q.id}:${q.version}`} initial={formFromQuotation(q)} quotation={q} />
      ) : (
        <Card><T style={{ color: colors.warn }}>{edit.reason}</T></Card>
      )}
    </Screen>
  );
}
