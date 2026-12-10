/**
 * Stock report: what you hold now (units and value at your cost), what moved in
 * a date range, your best sellers, and a spreadsheet of it all to share. Every
 * number is the server's; this screen only lays it out.
 */
import { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { formatPaise } from '../src/lib/money';
import { stockReportRoot } from '../src/features/listingCache';
import { csvFileName, RANGES, rangeDays, rangeLabel, stockCsv, type RangeKey } from '../src/features/stockReport';
import { colors, radius, spacing } from '../src/theme';
import { Banner, Button, Card, Chips, ErrorState, T } from '../src/ui';
import { Bone } from '../src/ui/Skeleton';

const stockReportKey = (from: string, to: string) => [...stockReportRoot, from, to] as const;

/** Phone: the share sheet (WhatsApp, email, Drive…). Web: a file download. */
async function shareCsv(name: string, csv: string) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  await Share.share({ title: name, message: csv });
}

export default function StockReportScreen() {
  const [range, setRange] = useState<RangeKey>('month');
  const { from, to } = rangeDays(range);
  const report = useQuery({ queryKey: stockReportKey(from, to), queryFn: () => api.stockReport({ from, to }) });
  const [shareError, setShareError] = useState('');
  const r = report.data;

  const share = async () => {
    if (!r) return;
    setShareError('');
    try {
      await shareCsv(csvFileName(r), stockCsv(r));
    } catch (e) {
      setShareError(errorMessage(e));
    }
  };

  return (
    <ScrollView
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}
      refreshControl={<RefreshControl refreshing={report.isRefetching} onRefresh={() => void report.refetch()} tintColor={colors.green} />}
    >
      <Chips scroll value={range} onChange={setRange} options={RANGES} />
      {report.isPending ? (
        <>
          <Bone h={96} r={16} />
          <Bone h={160} r={16} />
        </>
      ) : report.isError || !r ? (
        <ErrorState message={errorMessage(report.error)} onRetry={() => void report.refetch()} />
      ) : (
        <>
          <View style={styles.tiles}>
            <Tile label="Units you have" value={r.onHand.units.toLocaleString('en-IN')} sub={`${r.onHand.products} product${r.onHand.products === 1 ? '' : 's'} counted`} />
            <Tile label="Stock value" value={formatPaise(r.onHand.valuePaise)} sub="at your cost, before GST" />
          </View>
          {r.onHand.low || r.onHand.out ? (
            <Banner tone="warn" title="Needs restocking">
              {[r.onHand.out ? `${r.onHand.out} none left` : '', r.onHand.low ? `${r.onHand.low} running low` : ''].filter(Boolean).join(' · ')}
            </Banner>
          ) : null}

          <Card style={{ gap: spacing.xs }}>
            <T kind="label">What moved · {rangeLabel(r.from, r.to)}</T>
            <Line label="Came in" n={r.moved.received} sign="+" color={colors.green} />
            <Line label="Sold" n={r.moved.sold} sign="−" color={colors.red} />
            <Line label="Returned to you" n={r.moved.returned} sign="+" color={colors.green} />
            <Line label="Damaged" n={r.moved.damaged} sign="−" color={colors.red} />
            <Line label="Found when counting" n={r.moved.found} sign="+" color={colors.green} />
            <Line label="Missing when counting" n={r.moved.missing} sign="−" color={colors.red} />
          </Card>

          <Card style={{ gap: spacing.xs }}>
            <T kind="label">Best sellers · {rangeLabel(r.from, r.to)}</T>
            {r.topSold.length ? r.topSold.map((t, i) => (
              <Pressable key={t.listingId} style={styles.row} accessibilityRole="button" accessibilityLabel={`${t.title}, ${t.qty} sold`}
                onPress={() => router.push({ pathname: '/listing/[id]', params: { id: t.listingId } })}>
                <T kind="caption" style={{ width: 20 }}>{i + 1}</T>
                <T numberOfLines={1} style={{ flex: 1 }}>{t.title}</T>
                <T kind="bodyBold">{t.qty} sold</T>
              </Pressable>
            )) : <T kind="small">No sales recorded in these dates. Use Sold on a product when stock goes out.</T>}
          </Card>

          <Card style={{ gap: spacing.sm }}>
            <T kind="label">Spreadsheet</T>
            <T kind="small">Every counted product with its quantity and value, to open in Excel or Google Sheets.</T>
            {r.onHand.more ? <Banner tone="info">Only your first {r.onHand.products} products are included.</Banner> : null}
            {shareError ? <Banner tone="error">{shareError}</Banner> : null}
            <Button label={Platform.OS === 'web' ? 'Download spreadsheet' : 'Share spreadsheet'} icon="share-outline" variant="outline"
              disabled={!r.onHand.rows.length} onPress={() => void share()} />
          </Card>
        </>
      )}
    </ScrollView>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <View style={styles.tile}>
      <T kind="caption">{label}</T>
      <T kind="h1" numberOfLines={1}>{value}</T>
      <T kind="caption" numberOfLines={2}>{sub}</T>
    </View>
  );
}

function Line({ label, n, sign, color }: { label: string; n: number; sign: '+' | '−'; color: string }) {
  return (
    <View style={styles.row}>
      <T style={{ flex: 1 }}>{label}</T>
      <T kind="bodyBold" style={{ color: n ? color : colors.muted }}>{n ? `${sign}${n.toLocaleString('en-IN')}` : '0'}</T>
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', gap: spacing.md },
  tile: { flex: 1, gap: 2, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 },
});
