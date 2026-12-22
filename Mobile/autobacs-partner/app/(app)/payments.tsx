/**
 * My payments — READ ONLY. What Autobacs owes this supplier (open bills), their
 * credit with us, and the payments we approved or sent. Every figure is the
 * server's; the app adds nothing up except what it shows per row.
 */
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api, errorMessage, type OwedBill, type PaymentsSummary, type SupplierPayment } from '../../src/api';
import { shortDate } from '../../src/features/enquiry';
import { formatMoney as money, formatPaise } from '../../src/lib/money';
import { colors, elevation, radius, spacing, themed } from '../../src/theme';
import { Banner, Bone, Button, EmptyState, ErrorState, FadeIn, Logo, SkeletonList, T } from '../../src/ui';

const dayOf = (ymd: string) => (ymd ? shortDate(`${ymd}T00:00:00+05:30`) : '');

export default function Payments() {
  const summary = useQuery({ queryKey: ['payments', 'summary'], queryFn: () => api.paymentsSummary() });
  const list = useInfiniteQuery({
    queryKey: ['payments', 'list'],
    queryFn: ({ pageParam }) => api.listPayments({ cursor: pageParam, limit: 20 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const payments = list.data?.pages.flatMap((p) => p.items) ?? [];
  const refreshing = (summary.isRefetching || list.isRefetching) && !list.isFetchingNextPage;
  const refresh = () => {
    void summary.refetch();
    void list.refetch();
  };

  const header = (
    <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
      <View style={{ paddingTop: spacing.md }}>
        <Logo size={34} />
      </View>
      <T kind="display" style={{ fontSize: 26 }}>
        Payments
      </T>
      {summary.isPending ? <Bone h={110} r={16} /> : summary.isError ? <ErrorState message={errorMessage(summary.error)} onRetry={() => void summary.refetch()} /> : <Summary s={summary.data} />}
      {list.isError && payments.length ? <Banner tone="warn">{`Could not refresh payments. ${errorMessage(list.error)}`}</Banner> : null}
      {summary.data?.linked !== false ? <T kind="label" style={{ marginTop: spacing.md }}>Payments from Autobacs</T> : null}
      {summary.data?.linked ? <Button small variant="outline" icon="document-text-outline" label="Monthly statement" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/statement')} /> : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <FlatList
        data={summary.data?.linked === false ? [] : payments}
        keyExtractor={(p) => p.id}
        renderItem={({ item, index }) => (
          <FadeIn index={index}>
            <PaymentRow p={item} />
          </FadeIn>
        )}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
        ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.green} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage && !list.isError) void list.fetchNextPage();
        }}
        ListFooterComponent={
          list.isFetchingNextPage ? (
            <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} />
          ) : list.isFetchNextPageError ? (
            <Button label="Load more" variant="ghost" onPress={() => void list.fetchNextPage()} />
          ) : undefined
        }
        ListEmptyComponent={
          summary.data?.linked === false ? undefined : list.isPending ? (
            <SkeletonList rows={3} style={{ paddingHorizontal: 0 }} />
          ) : list.isError ? (
            <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
          ) : (
            <EmptyState icon="wallet-outline" title="No payments yet" body="Payments we approve or send you will show here, with the bank reference." />
          )
        }
      />
    </SafeAreaView>
  );
}

function Summary({ s }: { s: PaymentsSummary }) {
  if (!s.linked) {
    return (
      <EmptyState
        icon="link-outline"
        title="Not connected yet"
        body="Our procurement team still has to connect your account to their supplier list. Your bills and payments will show here after that."
      />
    );
  }
  const { owed, credit } = s;
  return (
    <View style={{ gap: spacing.md }}>
      <View style={[styles.card, { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft }]}>
        <T kind="small">Autobacs owes you</T>
        <T kind="display" style={{ fontSize: 28, color: colors.green }}>
          {formatPaise(owed.totalPaise)}
        </T>
        <T kind="caption">
          {owed.bills.length === 0
            ? 'Nothing due right now.'
            : `${owed.bills.length} open bill${owed.bills.length === 1 ? '' : 's'}${owed.more ? ' (showing the first 50)' : ''}${
                owed.amountMissing ? ` · ${owed.amountMissing} without an amount yet` : ''
              }`}
        </T>
      </View>
      {credit.map((c) => (
        <Banner key={c.currency} tone="info" title={`You owe Autobacs ${money(c.owedToUsPaise, c.currency)}`}>
          For example, a refund on a cancelled order. It is taken off your next payments.
        </Banner>
      ))}
      {owed.bills.map((b) => (
        <BillRow key={b.id} b={b} />
      ))}
    </View>
  );
}

function BillRow({ b }: { b: OwedBill }) {
  return (
    <View style={styles.card}>
      <View style={styles.rowTop}>
        <T kind="bodyBold">{b.billNumber ? `Your bill ${b.billNumber}` : b.number}</T>
        <T kind="bodyBold">{b.owedPaise == null ? 'Amount pending' : formatPaise(b.owedPaise)}</T>
      </View>
      <T kind="small">
        {b.dueDate ? `Due ${dayOf(b.dueDate)}` : 'No due date'}
        {b.orderNumber ? ` · Order ${b.orderNumber}` : ''}
      </T>
      {b.amountPaise != null && b.paidPaise > 0 ? (
        <T kind="caption">
          {formatPaise(b.paidPaise)} of {formatPaise(b.amountPaise)} paid
        </T>
      ) : null}
    </View>
  );
}

function PaymentRow({ p }: { p: SupplierPayment }) {
  const paid = p.state === 'paid';
  return (
    <View style={styles.card}>
      <View style={styles.rowTop}>
        <T kind="bodyBold">{p.byCredit ? 'Settled from credit' : money(p.amountPaise, p.currency)}</T>
        <View style={[styles.chip, { backgroundColor: paid ? colors.greenSoft : colors.goldSoft }]}>
          <T kind="caption" style={{ color: paid ? colors.green : colors.gold }}>
            {paid ? `Paid ${shortDate(p.paidAt)}` : 'Approved — paying soon'}
          </T>
        </View>
      </View>
      <T kind="small">
        {p.number}
        {p.orderNumber ? ` · Order ${p.orderNumber}` : ''}
      </T>
      {p.creditUsedPaise > 0 ? <T kind="caption">{money(p.creditUsedPaise, p.currency)} taken from your credit</T> : null}
      {p.reference ? (
        <T kind="caption" selectable>
          Bank ref: {p.reference}
        </T>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 2, ...elevation.e1 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  chip: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
}));
