/** One supplier: the overall rating, what it is made of, and every entry behind it, newest first. */
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { supplierFeedbackApi } from '../../src/api';
import { problemsText } from '../../src/api/supplierFeedback';
import { EntryCard } from '../../src/suppliers/EntryCard';
import { RatingChip } from '../../src/suppliers/RatingChip';
import { spacing } from '../../src/theme';
import { Chip, Row, Screen, T } from '../../src/ui';
import { Empty, PagedList, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { SUPPLIER_FEEDBACK_KEY } from '../../src/work/keys';

export default function SupplierHistory() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: [...SUPPLIER_FEEDBACK_KEY, 'supplier', id],
    queryFn: ({ pageParam }) => supplierFeedbackApi.supplier(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SUPPLIER_FEEDBACK_KEY }));
  const first = query.data?.pages[0];
  const rating = first?.supplier.rating;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: first?.supplier.name ?? 'Supplier history' }} />
      {rating ? (
        <Section title="Overall rating">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}><RatingChip rating={rating} />{rating.count ? <Chip label={rating.bandLabel} tone="grey" /> : null}</View>
          {rating.count ? rating.criteria.map((c) => <Row key={c.key} style={{ justifyContent: 'space-between' }}><T>{c.label}</T><T kind="bodyBold">{c.average == null ? 'No scores' : c.average.toFixed(1)}</T></Row>) : null}
          {rating.count ? <T kind="caption">{problemsText(rating)}</T> : null}
        </Section>
      ) : null}
      <PagedList query={query} what="Supplier ratings" rowsOf={(p) => p.entries} empty={<Empty icon="star-outline" title="No feedback yet" hint="Procurement adds it from Past orders." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((e) => <EntryCard key={e.id} entry={e} options={first!.options} showOrder />)}</View>} />
    </Screen>
  );
}
