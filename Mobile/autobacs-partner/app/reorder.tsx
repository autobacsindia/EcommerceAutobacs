/**
 * Reorder list: your own tracked products that are out of stock or at / below the
 * low-stock level you set, with a suggested quantity, and "Share as text" for
 * WhatsApp / SMS / email to whoever you buy from. Reads your records only — it
 * never changes what the Autobacs website shows.
 */
import { FlatList, RefreshControl, Share, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { useSession } from '../src/auth/session';
import { reorderKey } from '../src/features/listingCache';
import { REORDER_MAX, loadReorder, lowVariants, shareText, type ReorderItem } from '../src/lib/reorder';
import { colors, elevation, radius, spacing, themed } from '../src/theme';
import { Banner, Button, EmptyState, ErrorState, Loading, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable } from '../src/ui/selectable';

function ReorderContent() {
  const { account } = useSession();
  const q = useQuery({
    queryKey: reorderKey,
    queryFn: () => loadReorder(({ stock, cursor, limit }) => api.listListings({ stock, cursor, limit })),
  });
  const items = q.data?.items ?? [];
  const more = q.data?.more ?? false;
  const share = useMutation({
    mutationFn: () => Share.share({ message: shareText(items, { company: account?.companyName ?? '', more }) }),
  });

  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: colors.bg }}
      data={items}
      keyExtractor={(i) => i.id}
      renderItem={({ item }) => <Row it={item} />}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
      ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      ListHeaderComponent={
        items.length ? (
          <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
            <T kind="small">{'Out of stock or at your low-stock level. “Order” brings it back to twice that level.'}</T>
            <Button label="Share as text" icon="share-social-outline" onPress={() => share.mutate()} loading={share.isPending} />
            {share.isError ? <Banner tone="error">Could not open sharing on this phone.</Banner> : null}
            {q.isError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner> : null}
            {more ? <Banner tone="info">{`Showing the first ${REORDER_MAX}. Update stock on these and the rest will appear.`}</Banner> : null}
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        <EmptyState
          icon="checkmark-circle-outline"
          title="Nothing to reorder"
          body="Products show here when they run out or reach the low-stock level you set on them. Set it under Stock on a product."
        />
      }
    />
  );
}

function Row({ it }: { it: ReorderItem }) {
  const out = it.state === 'out';
  const code = [it.brand, it.partNumber || it.sku].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/listing/[id]', params: { id: it.id } })}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
      accessibilityRole="button"
      accessibilityLabel={`${it.title}, ${out ? 'out of stock' : `${it.qty} left`}${it.suggestedQty ? `, order ${it.suggestedQty}` : ''}`}
    >
      <View style={styles.top}>
        <T kind="bodyBold" style={{ flex: 1 }} numberOfLines={2}>{it.title}</T>
        <View style={[styles.pill, { backgroundColor: out ? colors.redSoft : colors.goldSoft }]}>
          <T kind="caption" style={{ color: out ? colors.red : colors.gold }}>{out ? 'None left' : `${it.qty} left`}</T>
        </View>
      </View>
      {code ? <T kind="caption">{code}</T> : null}
      <T kind="small">
        {it.lowAt > 0 ? `Low at ${it.lowAt}` : 'No low-stock level set'}
        {it.suggestedQty ? ` · Order ${it.suggestedQty}` : ''}
      </T>
      {lowVariants(it).map((v, i) => (
        <T key={`${i}-${v.name}`} kind="caption">
          {v.name}{v.sku ? ` (${v.sku})` : ''}: {v.qty <= 0 ? 'none' : `${v.qty} left`}
        </T>
      ))}
    </Pressable>
  );
}

const styles = themed(() => ({
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 2, ...elevation.e1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pill: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
}));

/** Feature switch "Reorder" (Developer head, staff panel → Feature switches). */
export default function Reorder() {
  return <FeatureScreen feature="reorder" name="Reorder"><ReorderContent /></FeatureScreen>;
}
