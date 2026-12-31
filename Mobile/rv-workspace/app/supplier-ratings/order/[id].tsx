/** One past order: what each supplier sent, how it ended, and the form or the saved entry for each. */
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplierFeedbackApi } from '../../../src/api';
import { formatDay, istDate } from '../../../src/lib/dates';
import { EntryCard } from '../../../src/suppliers/EntryCard';
import { FeedbackForm } from '../../../src/suppliers/FeedbackForm';
import { colors } from '../../../src/theme';
import { Button, ErrorState, Screen, T } from '../../../src/ui';
import { DetailSkeleton, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { SUPPLIER_FEEDBACK_KEY, SUPPLIERS_KEY } from '../../../src/work/keys';

export default function OrderFeedback() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...SUPPLIER_FEEDBACK_KEY, 'order', id], queryFn: () => supplierFeedbackApi.order(id) });
  const head = <Stack.Screen options={{ title: q.data ? `Order ${q.data.order.orderNumber}` : 'Supplier feedback' }} />;
  if (q.isPending) return <Screen>{head}<DetailSkeleton /></Screen>;
  if (!q.data) return <Screen>{head}<ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { order, options } = q.data;
  return (
    <Screen>
      {head}
      <T kind="caption">{formatDay(istDate(new Date(order.date)))}</T>
      {order.suppliers.map((s) => (
        <Section key={s.supplierId} title={s.name}>
          {s.items.map((i, n) => (
            <T key={`${i.itemId}:${n}`} kind="small">
              {[i.name, i.what].filter(Boolean).join(': ')}. {i.outcome}.{i.returnReasons?.length ? <T kind="small" style={{ color: colors.bad }}> Return reason: {i.returnReasons.join(', ')}.</T> : null}
            </T>
          ))}
          {s.feedback ? <EntryCard entry={s.feedback} options={options} /> : null}
          {s.can.give ? (
            <FeedbackForm options={options} onSave={async (body) => {
              await supplierFeedbackApi.give(order.id, s.supplierId, body);
              showToast({ text: `Feedback saved · ${s.name}`, icon: 'checkmark-circle-outline', tone: 'ok' });
              await Promise.all([SUPPLIER_FEEDBACK_KEY, SUPPLIERS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })));
            }} />
          ) : null}
          {!s.feedback && !s.can.give ? <T kind="small">{s.ready ? 'Waiting for Procurement’s feedback.' : 'Feedback opens when this is delivered, returned or cancelled.'}</T> : null}
          <Button label="See their history" variant="ghost" onPress={() => router.push({ pathname: '/supplier-ratings/[id]', params: { id: s.supplierId } })} />
        </Section>
      ))}
      {order.unlinked.map((u) => <T key={u.name} kind="small">{u.name} is not in the supplier list, so it cannot be rated yet. Add it in Suppliers with exactly this name.</T>)}
    </Screen>
  );
}
