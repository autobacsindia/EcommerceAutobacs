/** One stock take: count more, see the difference per product, finish, share. */
import { useState } from 'react';
import { Platform, RefreshControl, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { shortDate } from '../../src/features/enquiry';
import { takesRoot } from '../../src/features/listingCache';
import { diffLabel, takeCsv, takeSummary } from '../../src/features/stockTake';
import { FeatureScreen } from '../../src/featureFlags';
import { confirm } from '../../src/lib/dialog';
import { formatPaise } from '../../src/lib/money';
import { shareCsv } from '../../src/lib/shareCsv';
import { colors, spacing, themed } from '../../src/theme';
import { Banner, Button, Card, ErrorState, Loading, T } from '../../src/ui';

function TakeScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...takesRoot, id], queryFn: () => api.stockTakeReport(id) });
  const [shareError, setShareError] = useState('');
  const finish = useMutation({ mutationFn: () => api.finishStockTake(id), meta: { haptic: true }, onSuccess: () => qc.invalidateQueries({ queryKey: takesRoot }) });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const r = q.data;
  const { take: t, totals } = r;
  const open = t.status === 'open';
  const end = async () => {
    const left = r.notCountedTotal;
    const yes = await confirm({
      title: 'Finish this stock take?',
      message: `${left ? `${left} product${left === 1 ? ' has' : 's have'} stock here but ${left === 1 ? 'was' : 'were'} not counted. Their stock stays as it is. ` : ''}You cannot add counts after this.`,
      ok: 'Finish',
    });
    if (yes) finish.mutate();
  };
  const share = async () => {
    setShareError('');
    try { await shareCsv(`stock-take-${(t.finishedAt ?? t.startedAt ?? '').slice(0, 10)}.csv`, takeCsv(r)); } catch (e) { setShareError(errorMessage(e)); }
  };
  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}>
      <Card style={{ gap: spacing.xs }}>
        <T kind="h2">{t.godownName}</T>
        <T kind="caption">Started {t.startedAt ? shortDate(t.startedAt) : ''}{t.finishedAt ? ` · Finished ${shortDate(t.finishedAt)}` : ''}</T>
        <T kind="h1" style={{ color: totals.missing ? colors.red : colors.green }}>{takeSummary(totals)}</T>
        {totals.missing ? <T kind="small">Short by {formatPaise(totals.missingPaise)} at your cost</T> : null}
        {totals.found ? <T kind="small">Over by {formatPaise(totals.foundPaise)} at your cost</T> : null}
        <T kind="caption">{totals.products} product{totals.products === 1 ? '' : 's'} counted · {r.notCountedTotal} not counted</T>
      </Card>
      {open ? (
        <Button label={t.counts ? 'Count more' : 'Start counting'} icon="scan-outline"
          onPress={() => router.push({ pathname: '/stock-session', params: { mode: 'count', take: t.id, godown: t.godownId } })} />
      ) : null}
      {r.rows.length ? (
        <Card style={{ gap: spacing.xs }}>
          <T kind="label">Counted</T>
          {r.rows.map((x) => (
            <View key={`${x.listingId}-${x.variantId ?? ''}`} style={styles.row}>
              <View style={{ flex: 1 }}>
                <T numberOfLines={1}>{x.title}{x.variantName ? ` · ${x.variantName}` : ''}</T>
                <T kind="caption">Expected {x.expected} · Counted {x.counted}</T>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <T kind="bodyBold" style={{ color: x.diff < 0 ? colors.red : x.diff > 0 ? colors.gold : colors.green }}>{diffLabel(x.diff)}</T>
                {x.diff ? <T kind="caption">{formatPaise(Math.abs(x.diffPaise))}</T> : null}
              </View>
            </View>
          ))}
          {r.more ? <T kind="caption">Only the biggest differences are listed. The totals above cover every product.</T> : null}
          <T kind="caption">Sales recorded while counting are already allowed for in “Expected”.</T>
        </Card>
      ) : null}
      {r.notCounted.length ? (
        <Card style={{ gap: spacing.xs }}>
          <T kind="label">Not counted</T>
          {r.notCounted.map((x, i) => (
            <View key={`${x.listingId}-${i}`} style={styles.row}>
              <T numberOfLines={1} style={{ flex: 1 }}>{x.title}{x.variantName ? ` · ${x.variantName}` : ''}</T>
              <T kind="caption">{x.qty} in your records</T>
            </View>
          ))}
          {r.notCountedTotal > r.notCounted.length ? <T kind="caption">and {r.notCountedTotal - r.notCounted.length} more</T> : null}
        </Card>
      ) : null}
      {finish.isError ? <Banner tone="error">{errorMessage(finish.error)}</Banner> : null}
      {shareError ? <Banner tone="error">{shareError}</Banner> : null}
      {r.rows.length ? <Button variant="outline" icon="share-outline" label={Platform.OS === 'web' ? 'Download spreadsheet' : 'Share spreadsheet'} onPress={() => void share()} /> : null}
      {open && t.counts ? <Button variant="outline" icon="checkmark-done" label="Finish stock take" loading={finish.isPending} onPress={() => void end()} /> : null}
    </ScrollView>
  );
}

const styles = themed(() => ({ row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6 } }));

export default function Screen() {
  return <FeatureScreen feature="stock-count" name="Stock count"><TakeScreen /></FeatureScreen>;
}
