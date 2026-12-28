/**
 * What sells and what sits, from the supplier's own recorded sales: units and
 * value, units per day, best and slowest sellers. With `id`, one product.
 */
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import type { SalesDays, SalesInsights, SalesProduct } from '../src/api/types';
import { listingKey, salesRoot } from '../src/features/listingCache';
import { rangeLabel } from '../src/features/stockReport';
import { formatPaise } from '../src/lib/money';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Card, Chips, ErrorState, T } from '../src/ui';
import { Bone } from '../src/ui/Skeleton';
import { Pressable } from '../src/ui/selectable';

const DAYS: { value: SalesDays; label: string }[] = [{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }];
const n = (v: number) => v.toLocaleString('en-IN');

export default function Sales() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [days, setDays] = useState<SalesDays>(30);
  const q = useQuery({ queryKey: [...salesRoot, days, id ?? ''], queryFn: () => api.salesInsights({ days, listingId: id }) });
  const product = useQuery({ queryKey: listingKey(id ?? ''), queryFn: () => api.getListing(id ?? ''), enabled: !!id });
  const r = q.data;
  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}>
      {id ? <T kind="h2">{product.data?.title ?? ' '}</T> : null}
      <Chips value={days} onChange={setDays} options={DAYS} />
      {q.isPending ? (
        <><Bone h={96} r={16} /><Bone h={180} r={16} /></>
      ) : q.isError || !r ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <View style={styles.tile}>
              <T kind="caption">Units sold</T>
              <T kind="h1">{n(r.units)}</T>
              <T kind="caption">{n(r.previousUnits)} in the {r.days} days before</T>
            </View>
            <View style={styles.tile}>
              <T kind="caption">Sales value</T>
              <T kind="h1" numberOfLines={1}>{formatPaise(r.valuePaise)}</T>
              <T kind="caption">at your price, before GST</T>
            </View>
          </View>
          {r.estimated ? <Banner tone="info">Some older sales had no price saved, so today’s price is used for them.</Banner> : null}
          <Card style={{ gap: spacing.sm }}>
            <T kind="label">Units per day · {rangeLabel(r.from, r.to)}</T>
            <Trend daily={r.daily} />
            {r.returned ? <T kind="caption">{n(r.returned)} came back in this time. They are not taken off the numbers above.</T> : null}
          </Card>
          {id ? null : (
            <>
              <Ranked title="Best sellers" items={r.best} empty="No sales recorded in this time. Use Sold on a product when stock goes out." />
              <Ranked title="Slowest, still in stock" items={r.slow} empty="Nothing here. Products added in this time are left out." />
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

/** One bar per day; tap a bar to read it. Starts on the busiest day. */
function Trend({ daily }: { daily: SalesInsights['daily'] }) {
  const max = Math.max(...daily.map((d) => d.units), 0);
  const [picked, setPicked] = useState<string | null>(null);
  if (!max) return <T kind="small">No sales in this time.</T>;
  const shown = daily.find((d) => d.day === picked) ?? daily.find((d) => d.units === max)!;
  return (
    <View style={{ gap: spacing.xs }}>
      <T kind="bodyBold">{rangeLabel(shown.day, shown.day).split(' – ')[1]}: {n(shown.units)} sold{picked ? '' : ' (busiest day)'}</T>
      <View style={styles.bars}>
        {daily.map((d) => (
          <Pressable key={d.day} style={styles.slot} onPress={() => setPicked(d.day)} accessibilityLabel={`${d.day}, ${d.units} sold`}>
            <View style={[styles.bar, { height: d.units ? Math.max(3, Math.round((d.units / max) * 96)) : 1, backgroundColor: d.units ? colors.green : colors.line, opacity: !d.units || d.day === shown.day ? 1 : 0.45 }]} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Ranked({ title, items, empty }: { title: string; items: SalesProduct[]; empty: string }) {
  return (
    <Card style={{ gap: spacing.xs }}>
      <T kind="label">{title}</T>
      {items.length ? items.map((p, i) => (
        <Pressable key={p.listingId} style={styles.row} accessibilityRole="button" accessibilityLabel={`${p.title}, ${p.units} sold, ${p.onHand} in stock`}
          onPress={() => router.push({ pathname: '/sales', params: { id: p.listingId } })}>
          <T kind="caption" style={{ width: 20 }}>{i + 1}</T>
          <View style={{ flex: 1 }}>
            <T numberOfLines={1}>{p.title}</T>
            <T kind="caption">{p.units ? `${formatPaise(p.valuePaise)} · ` : ''}{n(p.onHand)} in stock</T>
          </View>
          <T kind="bodyBold">{n(p.units)} sold</T>
        </Pressable>
      )) : <T kind="small">{empty}</T>}
    </Card>
  );
}

const styles = themed(() => ({
  tile: { flex: 1, gap: 2, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  bars: { flexDirection: 'row', alignItems: 'flex-end', height: 100, gap: 1 },
  slot: { flex: 1, height: 100, justifyContent: 'flex-end' },
  bar: { borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6 },
}));
