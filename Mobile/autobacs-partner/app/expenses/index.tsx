/**
 * My expenses — the supplier's PRIVATE ledger and monthly report. Only they see
 * it; Autobacs never does. Every total here is the server's report.
 */
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage, type Expense, type ExpenseCategory, type ExpenseReport } from '../../src/api';
import { CATEGORY_LABEL, EXPENSE_CATEGORIES, METHOD_LABEL, barShares, dayLabel, monthLabel, shiftMonth, thisMonth } from '../../src/lib/expenses';
import { formatPaise } from '../../src/lib/money';
import { colors, radius, spacing, themed } from '../../src/theme';
import { Banner, Button, Card, Chips, EmptyState, Bone, ErrorState, SkeletonList, T } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable } from '../../src/ui/selectable';

export const expenseKeys = {
  all: ['expenses'] as const,
  list: (month: string, category: string) => ['expenses', 'list', month, category] as const,
  report: (to: string) => ['expenses', 'report', to] as const,
};
const SPAN = 6;

function ExpensesContent() {
  const now = thisMonth();
  const [month, setMonth] = useState(now);
  const [category, setCategory] = useState<ExpenseCategory | 'all'>('all');
  // The chart always ends at the newest month that keeps the picked one in view.
  const chartTo = month > shiftMonth(now, -SPAN + 1) ? now : shiftMonth(month, SPAN - 1);
  const report = useQuery({ queryKey: expenseKeys.report(chartTo), queryFn: () => api.expenseReport({ to: chartTo, months: SPAN }) });
  const list = useInfiniteQuery({
    queryKey: expenseKeys.list(month, category),
    queryFn: ({ pageParam }) => api.listExpenses({ month, category: category === 'all' ? null : category, cursor: pageParam, limit: 30 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const refresh = () => { void report.refetch(); void list.refetch(); };
  const pickMonth = (m: string) => { setMonth(m); setCategory('all'); };

  const header = (
    <View style={{ gap: spacing.md, marginBottom: spacing.md, paddingTop: spacing.md }}>
      <Banner tone="info">Private to you. Autobacs never sees your expenses.</Banner>
      <View style={styles.monthRow}>
        <Pressable onPress={() => pickMonth(shiftMonth(month, -1))} hitSlop={10} accessibilityRole="button" accessibilityLabel="Previous month">
          <Ionicons name="chevron-back" size={22} color={colors.green} />
        </Pressable>
        <T kind="h2">{monthLabel(month)}</T>
        <Pressable onPress={() => pickMonth(shiftMonth(month, 1))} disabled={month >= now} hitSlop={10} accessibilityRole="button" accessibilityLabel="Next month" style={{ opacity: month >= now ? 0.3 : 1 }}>
          <Ionicons name="chevron-forward" size={22} color={colors.green} />
        </Pressable>
      </View>
      {report.isPending ? <Bone h={96} r={16} /> : report.isError ? <ErrorState message={errorMessage(report.error)} onRetry={() => void report.refetch()} /> : (
        <ReportCard r={report.data} month={month} onMonth={pickMonth} onCategory={setCategory} />
      )}
      <Chips scroll value={category} onChange={setCategory}
        options={[{ value: 'all' as const, label: 'All' }, ...EXPENSE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))]} />
      {list.isError && rows.length ? <Banner tone="warn">{`Could not refresh. ${errorMessage(list.error)}`}</Banner> : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <FlatList
        data={rows}
        keyExtractor={(e) => e.id}
        renderItem={({ item }) => <Row e={item} />}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 120, flexGrow: 1 }}
        ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
        refreshControl={<RefreshControl refreshing={(report.isRefetching || list.isRefetching) && !list.isFetchingNextPage} onRefresh={refresh} tintColor={colors.green} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (list.hasNextPage && !list.isFetchingNextPage && !list.isError) void list.fetchNextPage(); }}
        ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} />
          : list.isFetchNextPageError ? <Button label="Load more" variant="ghost" onPress={() => void list.fetchNextPage()} /> : undefined}
        ListEmptyComponent={list.isPending ? <SkeletonList rows={4} style={{ paddingHorizontal: 0 }} /> : list.isError ? <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
          : <EmptyState icon="receipt-outline" title="Nothing here" body={`No ${category === 'all' ? '' : `${CATEGORY_LABEL[category].toLowerCase()} `}expenses in ${monthLabel(month)}.`} />}
      />
      <View style={styles.addBar}>
        <Button label="Add expense" icon="add" onPress={() => router.push('/expenses/edit')} />
      </View>
    </View>
  );
}

function ReportCard({ r, month, onMonth, onCategory }: { r: ExpenseReport; month: string; onMonth: (m: string) => void; onCategory: (c: ExpenseCategory) => void }) {
  const cur = r.months.find((m) => m.month === month);
  const prev = r.months.find((m) => m.month === shiftMonth(month, -1));
  const shares = barShares(r.months.map((m) => m.totalPaise));
  const top = cur?.byCategory[0]?.totalPaise || 0;
  return (
    <Card style={{ gap: spacing.md }}>
      <View>
        <T kind="small">Spent in {monthLabel(month)}</T>
        <T kind="display" style={{ fontSize: 28 }}>{formatPaise(cur?.totalPaise ?? 0)}</T>
        <T kind="caption">
          {`${cur?.count ?? 0} expense${cur?.count === 1 ? '' : 's'}`}
          {prev ? ` · ${formatPaise(prev.totalPaise)} in ${monthLabel(prev.month, true)}` : ''}
        </T>
      </View>
      <View style={styles.chart} accessibilityLabel={`Last ${r.months.length} months`}>
        {r.months.map((m, i) => (
          <Pressable key={m.month} onPress={() => onMonth(m.month)} style={styles.barCol} accessibilityRole="button" accessibilityLabel={`${monthLabel(m.month)}: ${formatPaise(m.totalPaise)}`}>
            <View style={styles.barTrack}>
              <View style={[styles.bar, { height: `${Math.max(shares[i] * 100, m.totalPaise ? 4 : 0)}%`, backgroundColor: m.month === month ? colors.green : colors.chrome }]} />
            </View>
            <T kind="caption" style={m.month === month ? { color: colors.green } : undefined}>{monthLabel(m.month, true)}</T>
          </Pressable>
        ))}
      </View>
      {cur?.byCategory.length ? (
        <View style={{ gap: spacing.sm }}>
          {cur.byCategory.map((c) => (
            <Pressable key={c.category} onPress={() => onCategory(c.category)} accessibilityRole="button" accessibilityLabel={`${CATEGORY_LABEL[c.category]}: ${formatPaise(c.totalPaise)}`}>
              <View style={styles.catTop}>
                <T kind="small">{CATEGORY_LABEL[c.category]}</T>
                <T kind="bodyBold">{formatPaise(c.totalPaise)}</T>
              </View>
              <View style={styles.catTrack}><View style={[styles.catBar, { width: `${top ? (c.totalPaise / top) * 100 : 0}%` }]} /></View>
            </Pressable>
          ))}
        </View>
      ) : null}
      <T kind="caption">{`${monthLabel(r.from, true)}–${monthLabel(r.to)}: ${formatPaise(r.totalPaise)} in all`}</T>
    </Card>
  );
}

function Row({ e }: { e: Expense }) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/expenses/edit', params: { id: e.id, e: JSON.stringify(e) } })}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.9 }]}
      accessibilityRole="button"
      accessibilityLabel={`${CATEGORY_LABEL[e.category]}, ${formatPaise(e.amountPaise)}, ${dayLabel(e.day)}`}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <T kind="bodyBold" numberOfLines={1}>{e.note || e.paidTo || CATEGORY_LABEL[e.category]}</T>
        <T kind="caption" numberOfLines={1}>{[dayLabel(e.day), CATEGORY_LABEL[e.category], METHOD_LABEL[e.method], e.note && e.paidTo ? e.paidTo : ''].filter(Boolean).join(' · ')}</T>
      </View>
      <T kind="bodyBold">{formatPaise(e.amountPaise)}</T>
    </Pressable>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chart: { flexDirection: 'row', gap: spacing.sm, height: 110, alignItems: 'flex-end' },
  barCol: { flex: 1, alignItems: 'center', gap: 4, height: '100%' },
  barTrack: { flex: 1, width: '70%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 4 },
  catTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  catTrack: { height: 6, backgroundColor: colors.page, borderRadius: 3, overflow: 'hidden', marginTop: 3 },
  catBar: { height: 6, backgroundColor: colors.green, borderRadius: 3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md },
  addBar: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.xl },
}));

/** Feature switch "Expenses" (Developer head, staff panel → Feature switches). */
export default function Expenses() {
  return <FeatureScreen feature="expenses" name="Expenses"><ExpensesContent /></FeatureScreen>;
}
