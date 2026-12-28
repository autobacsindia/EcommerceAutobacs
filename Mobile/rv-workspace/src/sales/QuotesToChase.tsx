/**
 * "Quotes to chase" on top of Quotations: open quotations nobody has touched for
 * some days, longest first (the server picks them). Shows nothing when there is
 * nothing to chase.
 */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { errorMessage, salesApi } from '../api';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import { chaseLine, chaseText } from '../lib/leadQuote';
import { QUOTATIONS_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Li, T } from '../ui';
import { Pressable } from '../ui/selectable';

export function QuotesToChase() {
  const q = useInfiniteQuery({
    queryKey: [...QUOTATIONS_KEY, 'chase'],
    queryFn: ({ pageParam }) => salesApi.quotesToChase(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p) => p.quotes) ?? [];
  if (q.error && !rows.length) return <T kind="small" style={{ color: colors.bad }}>Could not load quotes to chase: {errorMessage(q.error)}</T>;
  const first = q.data?.pages[0];
  if (!first || !rows.length) return null;
  const words = chaseText(first, rows.length);
  return (
    <Card style={{ gap: spacing.sm, borderColor: colors.warn }}>
      <T kind="bodyBold">{words.title}</T>
      <T kind="caption">{words.hint}</T>
      <View>
        {rows.map((r, i) => {
          const line = chaseLine(r);
          return (
            <Pressable key={r.id} accessibilityRole="button" accessibilityLabel={`Quotation ${r.number} for ${r.customer.name ?? ''}`}
              onPress={() => router.push({ pathname: '/quotations/[id]', params: { id: r.id } })}>
              <Li last={i === rows.length - 1}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{r.customer.name || 'No name'}</T>
                    <T kind="bodyBold">{rupees(r.totalAmount)}</T>
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <Chip label={line.sent} tone="warn" />
                    <T kind="caption">{[r.number, first.scope === 'team' ? r.salesPerson : null].filter(Boolean).join(' · ')}</T>
                  </View>
                  <T kind="caption">{line.idle} · valid until {formatWhen(r.validUntil)}</T>
                </View>
              </Li>
            </Pressable>
          );
        })}
      </View>
      {q.isFetchNextPageError ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T> : null}
      {q.hasNextPage ? <Button label="Show more" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
    </Card>
  );
}
