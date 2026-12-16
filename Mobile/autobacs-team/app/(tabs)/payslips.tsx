import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, ApiError, errorMessage, type SalaryStructure } from '../../src/api';
import { formatMonth } from '../../src/lib/dates';
import { formatPaise } from '../../src/lib/format';
import { colors } from '../../src/theme';
import { Button, Card, ComingSoon, EmptyState, ErrorState, FadeIn, Li, Screen, SkeletonList, T } from '../../src/ui';

const PAYSLIPS_KEY = ['payslips'] as const;
const SALARY_KEY = ['my-salary'] as const;

/**
 * My salary as HR set it (GET /hr/me/salary, newest row = the one in force).
 * Figures are the server's — the app adds nothing up. Hidden while HR has not
 * set one, or on an older server.
 */
function MySalary() {
  const q = useQuery({ queryKey: SALARY_KEY, queryFn: () => api.mySalary(), staleTime: 10 * 60_000 });
  if (q.isPending) return null;
  if (q.error) {
    if (q.error instanceof ApiError && q.error.notAvailable) return null;
    return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  }
  const current: SalaryStructure | undefined = q.data.items[0];
  if (!current) return null;
  const earnings = current.components.filter((c) => c.kind === 'earning');
  const deductions = current.components.filter((c) => c.kind === 'deduction');
  return (
    <Card style={{ paddingVertical: 4 }}>
      <Li>
        <View>
          <T kind="bodyBold">My salary</T>
          <T kind="small">From {formatMonth(current.effectiveFrom)} · per month</T>
        </View>
        <T kind="bodyBold">{formatPaise(current.grossMonthlyPaise)}</T>
      </Li>
      {[...earnings, ...deductions].map((c, i, all) => (
        <Li key={c.code} last={i === all.length - 1}>
          <T kind="small">{c.label}</T>
          <T kind="small">
            {c.kind === 'deduction' ? '− ' : ''}
            {formatPaise(c.monthlyPaise)}
          </T>
        </Li>
      ))}
      <T kind="caption" style={{ paddingVertical: 8 }}>
        Before PF, ESI, tax and attendance. Your payslip shows what was actually paid.
      </T>
    </Card>
  );
}

export default function Payslips() {
  const qc = useQueryClient();
  // Keyset pages of 24: older payslips used to be unreachable past the first page.
  const q = useInfiniteQuery({
    queryKey: PAYSLIPS_KEY,
    queryFn: ({ pageParam }) => api.payslips(pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Screen onRefresh={() => Promise.all([q.refetch(), qc.refetchQueries({ queryKey: SALARY_KEY })])}>
      <T kind="h1">Pay</T>
      <MySalary />
      <T kind="h2">Payslips</T>
      {q.isPending ? (
        <SkeletonList rows={4} />
      ) : q.error ? (
        (q.error as { notAvailable?: boolean }).notAvailable ? (
          <ComingSoon what="Your payslips" />
        ) : (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        )
      ) : items.length ? (
        <FadeIn>
          <Card style={{ paddingVertical: 4 }}>
            {items.map((p, i) => (
              <Pressable key={p.id} onPress={() => router.push({ pathname: '/payslip/[id]', params: { id: p.id } })} accessibilityRole="button">
                <Li last={i === items.length - 1}>
                  <View>
                    <T kind="bodyBold">{formatMonth(p.month)}</T>
                    <T kind="small">{p.kind === 'final_settlement' ? 'Final settlement' : 'Monthly salary'}</T>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <T kind="bodyBold">{formatPaise(p.netPaise)}</T>
                    <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                  </View>
                </Li>
              </Pressable>
            ))}
          </Card>
          {q.hasNextPage ? (
            <Button label="Show older" variant="ghost" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />
          ) : null}
        </FadeIn>
      ) : (
        <Card>
          <EmptyState icon="document-text-outline" title="No payslips yet" message="They appear here once HR releases them." />
        </Card>
      )}
    </Screen>
  );
}
